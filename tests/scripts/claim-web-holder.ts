// Claims a badge from the deployed test issuer as an account's did:web
// projection (the account is one the run makes and deletes,
// tests/helpers/testAccount.ts), the way src/lib/claim.ts does when an
// issuer accepts did:web and no did:key. (The test issuer takes both, and
// the wallet answers it with the account's did:key: holder-key.ts runs
// that. This script signs as the did:web all the same, since the issuer
// takes it, to keep the path checked.)
// signs in as a remembered client (a passkey credential added for the run,
// since only a session signed in with a passkey signs as the account),
// checks the projection the PWS server serves beside the log, creates an
// exchange, signs the DIDAuth presentation with the client's key under the
// did:web, and checks that the issuer verified it (it resolves the did:web
// over HTTPS) and bound the credential to that DID. Nothing is stored.
//
//   REGISTRATION_CODE=... BADGE_CLAIM_CODE=... npx tsx tests/scripts/claim-web-holder.ts [issuer-api-base]
import '@interop/http-client'
import { Ed25519Signature2020 } from '@interop/ed25519-signature'
import { securityLoader } from '@interop/security-document-loader'
import jsigs from '@interop/jsonld-signatures'
import { clientSigningKeyMultibase } from '@interop/wallet-core/webvh'
import { addPasskeyCredential, acceptedMethodsOf, chooseHolder, holderSigner, loginWithPassphrase, memoryClientKeyStore, requireTransient, sessionAgents, webDidOf } from '../../src/lib/identity'
import { randomBytes } from '../../src/lib/identity/bytes'
import { withTestAccount } from '../helpers/testAccount'

const issuerApi = (process.argv[2] ?? 'https://ko29d8ljta.execute-api.us-east-1.amazonaws.com').replace(/\/+$/, '')
let failures = 0
const check = (label: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` (${String(detail)})` : ''}`)
  if (!ok) failures++
}

await withTestAccount('web-holder', async ({ email, passphrase, config }) => {
  const transient = await loginWithPassphrase({ email, passphrase, config })
  const session = await addPasskeyCredential({ session: requireTransient(transient), prfOutput: randomBytes(32), config, store: memoryClientKeyStore(), label: 'Claim script passkey' })
  check('the session signs as the account (a remembered client)', session.kind === 'remembered')
  const webDid = webDidOf(session)
  check('the account has a did:web projection id', webDid.startsWith('did:web:'), webDid)

  // The projection, as a did:web resolver fetches it: beside the log in the
  // account Space's `id` collection
  const projectionUrl = `${config.serverUrl}/space/${session.spaceId}/id/did.json`
  const projection = (await (await fetch(projectionUrl)).json().catch(() => null)) as { id?: string; alsoKnownAs?: string[]; verificationMethod?: { id: string }[] } | null
  check('the server serves did.json', projection !== null, projectionUrl)
  check('the projection is the did:web, also known as the did:webvh', projection?.id === webDid && projection?.alsoKnownAs?.includes(session.did) === true)
  const { agents } = await sessionAgents(session)
  const multibase = clientSigningKeyMultibase({ keyAgent: agents.keyAgent })
  check("the projection lists the client's key under the did:web", projection?.verificationMethod?.some((vm) => vm.id === `${webDid}#${multibase}`) === true)

  // The exchange, as the wallet's claim runs it
  // The issuer gives the badge to wallet accounts (through an emailed link,
  // which a script cannot open) and to holders of its claim code, which
  // this run presents
  const createdResponse = await fetch(`${issuerApi}/workflows/lcw-sandbox-badge/exchanges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: process.env.BADGE_CLAIM_CODE ?? '' }),
  })
  check('the issuer accepts the claim code (BADGE_CLAIM_CODE)', createdResponse.ok, createdResponse.status)
  const created = (await createdResponse.json()) as {
    exchangeId: string
    verifiablePresentationRequest: { interact: { service: { serviceEndpoint: string }[] } }
  }
  const exchangeUrl = created.verifiablePresentationRequest.interact.service[0].serviceEndpoint
  const { verifiablePresentationRequest: vpr } = (await (await fetch(exchangeUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()) as {
    verifiablePresentationRequest: Record<string, unknown> & { challenge: string; domain: string }
  }
  const accepted = acceptedMethodsOf(vpr)
  check('the issuer states the DID methods it accepts', accepted.length > 0, accepted.join(', ') || 'none')
  check('the issuer takes a did:web', accepted.includes('web'))
  // Where an issuer takes a did:key the wallet answers with the account's;
  // one that takes only a did:web gets the projection, from a session
  // opened with a passkey
  check("the wallet answers this issuer with the account's did:key", chooseHolder(accepted, session.kind).use === 'key')
  const withoutKey = chooseHolder(accepted.filter((name) => name !== 'key'), session.kind)
  check('an issuer that takes no did:key gets an account DID', withoutKey.use === 'account', JSON.stringify(withoutKey))
  const method = withoutKey.use === 'account' ? withoutKey.method : 'web'

  const { did: holderDid, signer } = await holderSigner(session, method)
  const signedVp = await jsigs.sign(
    {
      '@context': ['https://www.w3.org/ns/credentials/v2', 'https://w3id.org/security/suites/ed25519-2020/v1'],
      type: ['VerifiablePresentation'],
      holder: holderDid,
    },
    {
      suite: new Ed25519Signature2020({ signer }),
      purpose: new jsigs.purposes.AuthenticationProofPurpose({ challenge: vpr.challenge, domain: vpr.domain }),
      documentLoader: securityLoader().build(),
    }
  )
  const res = await fetch(exchangeUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ verifiablePresentation: signedVp }) })
  const result = (await res.json().catch(() => ({}))) as { error?: string; verifiablePresentation?: { verifiableCredential?: { credentialSubject?: { id?: string } }[] } }
  check(`the issuer verified the DIDAuth signed as the ${method} holder`, res.ok, res.ok ? res.status : `${res.status} ${result.error ?? ''}`)
  const credential = result.verifiablePresentation?.verifiableCredential?.[0]
  check('the credential is bound to the account DID', credential?.credentialSubject?.id === holderDid, credential?.credentialSubject?.id)
})
process.exit(failures ? 1 : 0)
