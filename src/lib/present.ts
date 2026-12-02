import { Ed25519Signature2020 } from '@interop/ed25519-signature'
import { securityLoader } from '@interop/security-document-loader'
import jsigs from '@interop/jsonld-signatures'
import { getSessionWASClient } from './was'
import { getSession, accountMethodOf, holderSigner, type HolderSigner } from './identity'
import { PRIVATE_CREDENTIALS_COLLECTION } from '@interop/wallet-core/space'
import { buildPresentation } from './vpRequest'
import { sessionStores } from './credentialStore'
import { keyFrom, storedKeys } from './holderKey'
import { holderToProve, unprovenReasons, type Unproven } from './identity/holderChoice'

const documentLoader = securityLoader().build()

export interface WalletCredential {
  // Where the credential lives, for display and de-duplication
  collectionId: string
  resourceId: string
  // The unwrapped (bare) credential
  credential: Record<string, unknown>
}

// Loads every credential of the account (the private-credentials
// collection; unreadable or non-credential resources are left out by the
// store).
export async function loadWalletCredentials(): Promise<WalletCredential[]> {
  const stores = await sessionStores()
  if (!stores) {
    throw new Error('UNAUTHORIZED')
  }
  return (await stores.store.loadCredentials()).map(({ rid, body }) => ({ collectionId: PRIVATE_CREDENTIALS_COLLECTION, resourceId: rid, credential: body }))
}

const subjectIdOf = (credential: Record<string, unknown>): string | undefined => {
  const subject = credential.credentialSubject as { id?: unknown } | undefined
  return typeof subject?.id === 'string' ? subject.id : undefined
}

// The proof one presentation of these credentials can carry: the
// identifier the wallet signs as, and its signer. The wallet can sign for
// the account's did:key or a did:key from an earlier claim (their keys are
// in the space's dids collection, which any session reads), and for the
// account's own DIDs (its did:webvh or did:web projection, signed by the
// session's key, which both documents list) when the session was opened
// with a passkey. Of the credentials' subjects it can sign for, it proves
// the one the most of them were issued to (holderToProve). Null when it can
// sign for none.
async function holderProof(credentials: Record<string, unknown>[]): Promise<{ did: string; signer: HolderSigner } | null> {
  const account = getSession()
  const subjects = credentials.map(subjectIdOf)
  const ownMethod = (did: string) => (account && account.kind === 'remembered' ? accountMethodOf(account, did) : null)
  const session = subjects.some((subject) => subject?.startsWith('did:key:')) ? await getSessionWASClient() : null
  const keys = session ? await storedKeys(session.space) : []
  const did = holderToProve(subjects, (subject) => Boolean(ownMethod(subject)) || keys.some((key) => key.controller === subject))
  if (!did) {
    return null
  }
  const method = ownMethod(did)
  if (method && account) {
    return { did, signer: (await holderSigner(account, method)).signer }
  }
  const stored = keys.find((key) => key.controller === did)
  return stored ? { did, signer: (await keyFrom(stored)).signer() } : null
}

// For each credential, in order: null when a presentation of them proves
// the wallet holds it, else why it does not. Nothing is unproven when the
// request asks for no proof, and a credential that names no identifier has
// nothing to prove.
export async function unprovenIn({
  credentials,
  didAuth,
  challenge,
}: {
  credentials: Record<string, unknown>[]
  didAuth: boolean
  challenge?: string
}): Promise<(Unproven | null)[]> {
  if (!didAuth || !challenge) {
    return credentials.map(() => null)
  }
  const account = getSession()
  const proof = await holderProof(credentials)
  return unprovenReasons({
    subjects: credentials.map(subjectIdOf),
    proven: proof?.did,
    ownedByAccount: (did) => Boolean(account && accountMethodOf(account, did)),
    sessionKind: account?.kind,
  })
}

// Builds the response presentation for a request. Signed as the holder when
// the request asked for DIDAuthentication with a challenge AND the wallet
// can sign for the subject of one of the selected credentials (holderProof
// above chooses which); unsigned otherwise — the mobile wallet's rule for
// when to sign, which also satisfies requesters like VerifierPlus that send
// no challenge and check no proof.
// One presentation proves one identifier, so a selected credential issued
// to another is sent in it unproven (unprovenIn says which).
export async function presentationFor({
  credentials,
  didAuth,
  challenge,
  domain,
}: {
  credentials: Record<string, unknown>[]
  didAuth: boolean
  challenge?: string
  domain?: string
}): Promise<Record<string, unknown>> {
  const account = getSession()
  // The holder an unsigned presentation names: the first credential's
  // subject, when it is a did:key or (in a session opened with a passkey)
  // one of the account's own DIDs
  const first = subjectIdOf(credentials[0] ?? {})
  const own = account && first && account.kind === 'remembered' ? accountMethodOf(account, first) : null
  const named = first && (own || first.startsWith('did:key:')) ? first : undefined

  const proof = didAuth && challenge ? await holderProof(credentials) : null
  if (!proof) {
    // No proof asked for, or no key for any of them: send unsigned rather
    // than fail the share
    return buildPresentation({ credentials, holder: named })
  }
  const presentation = {
    ...buildPresentation({ credentials, holder: proof.did }),
    // The suite context defines the proof terms; the @interop suite does not
    // add it automatically (same note as claim.ts)
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      'https://w3id.org/security/suites/ed25519-2020/v1',
    ],
  }
  return jsigs.sign(presentation, {
    suite: new Ed25519Signature2020({ signer: proof.signer }),
    purpose: new jsigs.purposes.AuthenticationProofPurpose({ challenge, domain }),
    documentLoader,
  })
}
