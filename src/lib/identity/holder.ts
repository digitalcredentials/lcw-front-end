import { convertWebvhIdToWebId } from '@interop/did-method-webvh'
import { clientSigningKeyMultibase } from '@interop/wallet-core/webvh'
import { sessionAgents, type Session } from './session'
import type { AccountDidMethod } from './holderChoice'

// Signing as the account: the account's own DIDs and the signer that proves
// them. An account has two DIDs for the same document: its did:webvh, and
// the did:web projection served beside the log (did.json), which any
// verifier that resolves did:web can use. Both list every enrolled client's
// signing key, so a remembered session's client can sign as either. A
// transient session's visit key is listed in the client annex, not the
// account document, so such a session cannot sign as the account.
//
// When the wallet answers with one of these, and when with the account's
// did:key instead, is decided in holderChoice.ts.

export type { AccountDidMethod } from './holderChoice'

export const webDidOf = (session: Pick<Session, 'did'>): string => convertWebvhIdToWebId(session.did)

export function accountDid(session: Pick<Session, 'did'>, method: AccountDidMethod): string {
  return method === 'webvh' ? session.did : webDidOf(session)
}

// Which of the account's DIDs `did` is, or null when it is neither.
export function accountMethodOf(session: Pick<Session, 'did'>, did: string): AccountDidMethod | null {
  if (did === session.did) {
    return 'webvh'
  }
  if (did === webDidOf(session)) {
    return 'web'
  }
  return null
}

// A signer in the shape the Ed25519Signature2020 suite takes: its id is the
// verification method the proof names.
export interface HolderSigner {
  id: string
  algorithm?: string
  sign: (options: { data: Uint8Array }) => Promise<Uint8Array>
}

// A remembered session's client key as a signer whose id names the key in
// the chosen DID's document: <did>#<multibase>.
export async function holderSigner(session: Session, method: AccountDidMethod): Promise<{ did: string; signer: HolderSigner }> {
  if (session.kind !== 'remembered') {
    throw new Error('Only a session opened with a passkey can sign as the account.')
  }
  const did = accountDid(session, method)
  const { agents } = await sessionAgents(session)
  const signer = agents.keyAgent.getSigner() as { algorithm?: string; sign: (options: { data: Uint8Array }) => Promise<Uint8Array> }
  return {
    did,
    signer: {
      id: `${did}#${clientSigningKeyMultibase({ keyAgent: agents.keyAgent })}`,
      algorithm: signer.algorithm ?? 'Ed25519',
      sign: (options) => signer.sign(options),
    },
  }
}
