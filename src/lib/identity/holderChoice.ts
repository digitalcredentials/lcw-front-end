// The rules for the identifier a credential is issued to and proven with,
// kept apart from the code that signs (holder.ts) and stores (holderKey.ts)
// so they can be checked on their own.
//
// The wallet has one did:key for the whole account, kept encrypted in the
// account Space (the dids collection). Every credential is claimed with it
// when the issuer takes a did:key, whatever the session, so every
// credential in the wallet can be proven together, from any session: a
// session opened with a password and one opened with a passkey both read
// the key from the Space. Before, a password session made a new did:key for
// each claim and a passkey session claimed as the account's own DID, and a
// presentation proves one identifier, so credentials from two claims could
// not be proven in one presentation.
//
// The account's own DIDs (its did:webvh and the did:web projection) are
// still used where an issuer takes no did:key. Only a session opened with a
// passkey can sign as the account, so a password session cannot claim from
// such an issuer.

export type AccountDidMethod = 'webvh' | 'web'

// The methods a request's DIDAuthentication query accepts, by name, in the
// request's order; empty when it states none.
export function acceptedMethodsOf(vpr: Record<string, unknown> | undefined): string[] {
  const queries = [vpr?.query ?? []].flat() as { type?: string; acceptedMethods?: unknown }[]
  const didAuth = queries.find((query) => query?.type === 'DIDAuthentication' || query?.type === 'DIDAuth')
  return [didAuth?.acceptedMethods ?? []]
    .flat()
    .map((entry) => (typeof entry === 'string' ? entry : (entry as { method?: unknown })?.method))
    .filter((method): method is string => typeof method === 'string')
    .map((method) => method.replace(/^did:/, ''))
}

// What the wallet answers an issuer's DIDAuthentication request with
export type HolderChoice =
  // The account's did:key
  | { use: 'key' }
  // One of the account's own DIDs, signed by the session's enrolled client
  | { use: 'account'; method: AccountDidMethod }
  // Nothing the wallet can sign for: the issuer takes only the account's own
  // DIDs and the session was not opened with a passkey, or it takes no
  // method the wallet has
  | { use: 'none'; why: 'needs-passkey' | 'no-method' }

// The account's did:key whenever the issuer takes one, or states no methods
// (as issuers that take a did:key commonly do); else the account's
// did:webvh, else its did:web projection, from a session that can sign as
// the account.
export function chooseHolder(accepted: string[], sessionKind: 'transient' | 'remembered' | undefined): HolderChoice {
  if (accepted.length === 0 || accepted.includes('key')) {
    return { use: 'key' }
  }
  const method: AccountDidMethod | null = accepted.includes('webvh') ? 'webvh' : accepted.includes('web') ? 'web' : null
  if (!method) {
    return { use: 'none', why: 'no-method' }
  }
  return sessionKind === 'remembered' ? { use: 'account', method } : { use: 'none', why: 'needs-passkey' }
}

// A key document in the Space's dids collection: an exported
// Ed25519VerificationKey with its secret. The account's own key carries
// `purpose` and the time it was made.
export const HOLDER_KEY_PURPOSE = 'account-holder'

export interface StoredKey {
  // The did:key the key is
  controller?: unknown
  purpose?: unknown
  created?: unknown
  [field: string]: unknown
}

// The account's key among the stored ones: the one marked as it. Two
// sessions claiming for the first time at the same moment can each make
// one; every session then settles on the same one, the earliest made (the
// smaller DID where the times are equal), and the other is left unused.
export function pickHolderKey<Key extends StoredKey>(keys: Key[]): Key | null {
  const marked = keys.flatMap((key) =>
    key.purpose === HOLDER_KEY_PURPOSE && typeof key.controller === 'string' && key.controller.startsWith('did:key:') && typeof key.created === 'string'
      ? [{ key, did: key.controller, created: key.created }]
      : []
  )
  marked.sort((a, b) => a.created.localeCompare(b.created) || a.did.localeCompare(b.did))
  return marked[0]?.key ?? null
}

// A presentation proves one identifier: the wallet signs it once, as one
// holder. A credential issued to another identifier is in the presentation
// unproven, and a site that checks the holder refuses it. So the wallet
// proves the identifier that covers the most selected credentials, among
// those it can sign for (the one selected earliest where two cover as
// many).
export function holderToProve(subjects: (string | undefined)[], canSignFor: (did: string) => boolean): string | undefined {
  // In order of first appearance, which a Map keeps
  const covered = new Map<string, number>()
  for (const subject of subjects) {
    if (typeof subject === 'string' && canSignFor(subject)) {
      covered.set(subject, (covered.get(subject) ?? 0) + 1)
    }
  }
  let proven: string | undefined
  let most = 0
  for (const [did, count] of covered) {
    if (count > most) {
      proven = did
      most = count
    }
  }
  return proven
}

// Why a selected credential is not covered by the presentation's proof
export type Unproven =
  // Another identifier is the one being proven
  | 'other-identifier'
  // It was issued to the account's own DID, which only a session opened
  // with a passkey signs for
  | 'needs-passkey'
  // The wallet holds no key for the identifier it was issued to (or it
  // names none)
  | 'no-key'

// For each selected credential, in order: null when the proof covers it or
// it names no identifier (there is nothing to prove), else why not.
// `ownedByAccount` says whether an identifier is one of the account's own
// DIDs.
export function unprovenReasons({
  subjects,
  proven,
  ownedByAccount,
  sessionKind,
}: {
  subjects: (string | undefined)[]
  proven: string | undefined
  ownedByAccount: (did: string) => boolean
  sessionKind: 'transient' | 'remembered' | undefined
}): (Unproven | null)[] {
  return subjects.map((subject) => {
    if (subject === undefined) {
      return null
    }
    if (proven !== undefined) {
      return subject === proven ? null : 'other-identifier'
    }
    return ownedByAccount(subject) && sessionKind !== 'remembered' ? 'needs-passkey' : 'no-key'
  })
}
