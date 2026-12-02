import { Ed25519Signature2020 } from '@interop/ed25519-signature'
import { securityLoader } from '@interop/security-document-loader'
import jsigs from '@interop/jsonld-signatures'
import { getSessionWASClient } from './was'
import { sessionStores } from './credentialStore'
import { IssuerError, PlainError, outsideText } from './errors'
import { getSession, acceptedMethodsOf, chooseHolder, holderSigner, type HolderSigner } from './identity'
import { accountHolderKey } from './holderKey'
import { claimedCredentials } from './claimed'

const documentLoader = securityLoader().build()

const originOf = (address: unknown): string | null => {
  try {
    return typeof address === 'string' ? new URL(address).origin : null
  } catch {
    return null
  }
}

export interface ClaimResult {
  // The issued credentials (what gets stored): one, or several when the
  // issuer issues more than one in the exchange
  credentials: Record<string, unknown>[]
  // The presentation the issuer returned them in (handed back to the
  // issuer's page by the CHAPI flow)
  envelope: Record<string, unknown>
  // The wallet DID the credentials are bound to
  holderDid: string
}

// Runs a VC API (VCALM) exchange against the issuer:
//   1. POST {} -> a DIDAuthentication presentation request (challenge/domain)
//   2. choose the holder DID: the account's own did:key (kept in the
//      space's "dids" collection, the same one for every claim) when the
//      request's acceptedMethods take a did:key or name none; else the
//      account's did:webvh or did:web projection, from a session opened
//      with a passkey (src/lib/identity/holderChoice.ts)
//   3. sign a DIDAuth presentation with it and POST it back
//   4. receive the issued credentials (one or several), bound to that DID
//
// `ownDomainOnly` is for an exchange whose address came in a link, with no
// wallet chooser vouching for the page that asked: the wallet then signs
// only for the site it is talking to, so an address in a link cannot have
// it sign a proof made out to some other site.
export async function runExchange(exchangeUrl: string, { ownDomainOnly = false }: { ownDomainOnly?: boolean } = {}): Promise<ClaimResult> {
  const session = await getSessionWASClient()
  const account = getSession()
  if (!session || !account) {
    throw new Error('UNAUTHORIZED')
  }

  // 1. The issuer's DIDAuthentication request
  const vprResponse = await fetch(exchangeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  }).catch((err) => {
    throw new IssuerError('The issuer could not be reached.', undefined, err)
  })
  if (!vprResponse.ok) {
    throw new IssuerError(`The issuer rejected the exchange (${vprResponse.status}).`, vprResponse.status)
  }
  const { verifiablePresentationRequest: vpr } = await vprResponse.json()
  if (!vpr?.challenge || !vpr?.domain) {
    // The message stays plain; the request itself is kept for diagnosis
    console.warn('Exchange request is missing its challenge or domain:', vpr)
    throw new PlainError("The issuer's request was incomplete, so we couldn't collect the credential. Go back to the issuer's page and try again.")
  }
  if (ownDomainOnly && originOf(vpr.domain) !== originOf(exchangeUrl)) {
    console.warn('Exchange request names another site as its domain:', vpr.domain, 'from', exchangeUrl)
    throw new PlainError("The issuer's request names a different site than the one it came from, so we stopped. Go back to the issuer's page and try again.")
  }

  // 2. The holder DID and its signer: the account's did:key wherever the
  // issuer takes one, so everything in the wallet is issued to the one
  // identifier and can be proven together from any session
  const choice = chooseHolder(acceptedMethodsOf(vpr), account.kind)
  let holderDid: string
  let signer: HolderSigner
  if (choice.use === 'key') {
    const { did, key } = await accountHolderKey(session.space)
    holderDid = did
    signer = key.signer()
  } else if (choice.use === 'account') {
    ;({ did: holderDid, signer } = await holderSigner(account, choice.method))
  } else if (choice.why === 'needs-passkey') {
    // Only a session opened with a passkey signs as the account
    throw new PlainError(
      "This issuer only takes an identifier your wallet can use after a passkey sign-in. Go back to the issuer's page, try again, and confirm with your passkey."
    )
  } else {
    throw new PlainError("This issuer asks for a kind of identifier this wallet doesn't have, so we couldn't collect the credential.")
  }

  // 3. DIDAuth: prove control of the DID against the issuer's challenge
  // The suite context defines the proof terms (challenge, domain); the
  // @interop suite does not add it automatically
  const presentation = {
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      'https://w3id.org/security/suites/ed25519-2020/v1'
    ],
    type: ['VerifiablePresentation'],
    holder: holderDid
  }
  const signedVp = await jsigs.sign(presentation, {
    suite: new Ed25519Signature2020({ signer }),
    purpose: new jsigs.purposes.AuthenticationProofPurpose({
      challenge: vpr.challenge,
      domain: vpr.domain
    }),
    documentLoader
  })

  // 4. The issued credentials come back in a presentation envelope
  const issueResponse = await fetch(exchangeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ verifiablePresentation: signedVp })
  }).catch((err) => {
    throw new IssuerError('The issuer could not be reached.', undefined, err)
  })
  const result = await issueResponse.json().catch(() => ({}))
  if (!issueResponse.ok) {
    throw new IssuerError(outsideText(result.error) ?? `The issuer rejected the presentation (${issueResponse.status}).`, issueResponse.status)
  }
  const envelope = result.verifiablePresentation
  const credentials = claimedCredentials(envelope)
  if (!credentials.length) {
    throw new PlainError("The issuer didn't send a credential. Go back to the issuer's page and try again.")
  }
  return { credentials, envelope, holderDid }
}

// Saves one claimed credential in the account's private-credentials, with
// the holder's tags. Resolves to its content cid.
export async function saveCredential({ tags, credential }: { tags: string[]; credential: Record<string, unknown> }): Promise<{ cid: string }> {
  const stores = await sessionStores()
  if (!stores) {
    throw new Error('UNAUTHORIZED')
  }
  return stores.store.addCredential({ body: credential, tags })
}
