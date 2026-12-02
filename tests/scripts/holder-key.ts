// The account's one did:key, against the deployed test issuer and PWS
// server, on an account the run makes and deletes
// (tests/helpers/testAccount.ts). Runs the wallet's own claim and share code
// (src/lib/claim.ts, src/lib/present.ts):
//
//   - two claims from a password session and one from a passkey session are
//     all issued to the same did:key, whose key is stored once in the
//     account Space
//   - a presentation of all three is signed as that did:key from either
//     session, and its proof verifies
//   - a selection that includes credentials issued to other identifiers
//     is signed for the identifier that covers the most of them, and the
//     others are reported: a presentation proves one identifier
//
//   REGISTRATION_CODE=... BADGE_CLAIM_CODE=... npx tsx tests/scripts/holder-key.ts [issuer-api-base]
import '@interop/http-client'
import { Ed25519Signature2020 } from '@interop/ed25519-signature'
import { securityLoader } from '@interop/security-document-loader'
import jsigs from '@interop/jsonld-signatures'
import { addPasskeyCredential, loginWithPassphrase, memoryClientKeyStore, requireTransient, setSession, webDidOf } from '../../src/lib/identity'
import { randomBytes } from '../../src/lib/identity/bytes'
import { HOLDER_KEY_PURPOSE } from '../../src/lib/identity/holderChoice'
import { runExchange } from '../../src/lib/claim'
import { presentationFor, unprovenIn } from '../../src/lib/present'
import { storedKeys } from '../../src/lib/holderKey'
import { getSessionWASClient } from '../../src/lib/was'
import { withTestAccount } from '../helpers/testAccount'

const issuerApi = (process.argv[2] ?? 'https://ko29d8ljta.execute-api.us-east-1.amazonaws.com').replace(/\/+$/, '')
const documentLoader = securityLoader().build()
let failures = 0
const check = (label: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` (${String(detail)})` : ''}`)
  if (!ok) failures++
}

// A fresh exchange at the issuer, which gives the badge to holders of its
// claim code (a script cannot open the emailed link a wallet account gets)
async function exchange(): Promise<string> {
  const created = await fetch(`${issuerApi}/workflows/lcw-sandbox-badge/exchanges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: process.env.BADGE_CLAIM_CODE ?? '' }),
  })
  if (!created.ok) {
    throw new Error(`The issuer refused the exchange (${created.status}): set BADGE_CLAIM_CODE to its claim code.`)
  }
  const body = (await created.json()) as { verifiablePresentationRequest: { interact: { service: { serviceEndpoint: string }[] } } }
  return body.verifiablePresentationRequest.interact.service[0].serviceEndpoint
}

const subjectOf = (credential: Record<string, unknown>) => (credential.credentialSubject as { id?: string } | undefined)?.id

// A presentation asked for with DIDAuthentication, and whether its proof
// verifies against the challenge
async function present(credentials: Record<string, unknown>[]) {
  const challenge = `challenge-${Date.now()}`
  const domain = 'https://verifier.example'
  const vp = await presentationFor({ credentials, didAuth: true, challenge, domain })
  const result = vp.proof
    ? await jsigs.verify(vp, { suite: new Ed25519Signature2020(), purpose: new jsigs.purposes.AuthenticationProofPurpose({ challenge, domain }), documentLoader })
    : { verified: false }
  return { vp, verified: result.verified === true, unproven: await unprovenIn({ credentials, didAuth: true, challenge }) }
}

await withTestAccount('holder-key', async ({ email, passphrase, config }) => {
  // --- a password session: two claims ---------------------------------------
  const password = await loginWithPassphrase({ email, passphrase, config })
  check('the password opens a transient session', password.kind === 'transient', password.kind)
  setSession(password)
  const first = await runExchange(await exchange())
  const second = await runExchange(await exchange())
  check('a claim from a password session is issued to a did:key', first.holderDid.startsWith('did:key:'), first.holderDid)
  check('the credential names that did:key as its subject', subjectOf(first.credentials[0]) === first.holderDid)
  check('a second claim is issued to the same did:key', second.holderDid === first.holderDid && subjectOf(second.credentials[0]) === first.holderDid, second.holderDid)

  const space = (await getSessionWASClient())!.space
  const keys = await storedKeys(space)
  const marked = keys.filter((key) => key.purpose === HOLDER_KEY_PURPOSE)
  check('the Space holds one key, marked as the account\'s', keys.length === 1 && marked.length === 1 && marked[0].controller === first.holderDid, `${keys.length} stored, ${marked.length} marked`)
  check('the stored key carries its secret and the time it was made', typeof marked[0]?.created === 'string' && Object.keys(marked[0] ?? {}).some((field) => /secret|private/i.test(field)))

  // --- a passkey session: a third claim --------------------------------------
  const remembered = await addPasskeyCredential({ session: requireTransient(password), prfOutput: randomBytes(32), config, store: memoryClientKeyStore(), label: 'Holder key script passkey' })
  check('the passkey opens a remembered session', remembered.kind === 'remembered', remembered.kind)
  setSession(remembered)
  const third = await runExchange(await exchange())
  check("a claim from a passkey session is issued to the same did:key, not the account's DID", third.holderDid === first.holderDid && subjectOf(third.credentials[0]) === first.holderDid, third.holderDid)
  check('no second key was stored', (await storedKeys(space)).length === 1)

  // --- one presentation proves all three, from either session ----------------
  const all = [third.credentials[0], first.credentials[0], second.credentials[0]]
  let shown = await present(all)
  check('a passkey session signs the presentation as the did:key', shown.vp.holder === first.holderDid && shown.verified, String(shown.vp.holder))
  check('nothing in it is unproven', shown.unproven.every((reason) => reason === null), JSON.stringify(shown.unproven))

  setSession(await loginWithPassphrase({ email, passphrase, config }))
  shown = await present(all)
  check('a later password session signs the same presentation as the did:key', shown.vp.holder === first.holderDid && shown.verified, String(shown.vp.holder))
  check('nothing in it is unproven', shown.unproven.every((reason) => reason === null), JSON.stringify(shown.unproven))

  // --- credentials issued to other identifiers --------------------------------
  // As issued to the account's did:web (an issuer that takes no did:key), and
  // to an identifier the wallet has no key for (a credential added from a file)
  const toAccountDid = { ...first.credentials[0], credentialSubject: { ...(first.credentials[0].credentialSubject as object), id: webDidOf(remembered) } }
  const toSomeoneElse = { ...first.credentials[0], credentialSubject: { ...(first.credentials[0].credentialSubject as object), id: 'did:key:z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH' } }
  shown = await present([toSomeoneElse, first.credentials[0], toAccountDid])
  check('a password session proves the did:key, the only one it can sign for', shown.vp.holder === first.holderDid && shown.verified)
  check('and reports the two it does not prove', JSON.stringify(shown.unproven) === JSON.stringify(['other-identifier', null, 'other-identifier']), JSON.stringify(shown.unproven))
  shown = await present([toAccountDid, toSomeoneElse])
  check('with nothing it can sign for, a password session sends the presentation unsigned', !shown.vp.proof)
  check("and says the account's DID needs a passkey, and the other has no key", JSON.stringify(shown.unproven) === JSON.stringify(['needs-passkey', 'no-key']), JSON.stringify(shown.unproven))

  setSession(remembered)
  shown = await present([toAccountDid, first.credentials[0]])
  check("a passkey session can sign as the account's did:web: with one credential on each, the first selected", shown.vp.holder === webDidOf(remembered) && shown.verified, String(shown.vp.holder))
  check('and reports the did:key credential as the one not proven', JSON.stringify(shown.unproven) === JSON.stringify([null, 'other-identifier']), JSON.stringify(shown.unproven))
  shown = await present([toAccountDid, first.credentials[0], second.credentials[0]])
  check('with more credentials on the did:key, it proves the did:key', shown.vp.holder === first.holderDid && shown.verified, String(shown.vp.holder))
  check("and reports the account's-DID credential as the one not proven", JSON.stringify(shown.unproven) === JSON.stringify(['other-identifier', null, null]), JSON.stringify(shown.unproven))
})
process.exit(failures ? 1 : 0)
