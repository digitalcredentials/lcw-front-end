import { Ed25519VerificationKey } from '@interop/ed25519-verification-key'
import type { ResourceData, Space } from '@interop/pws-client'
import { ensureEncryptedCollection } from './edv'
import { DIDS_COLLECTION } from './credentials'
import { HOLDER_KEY_PURPOSE, pickHolderKey, type StoredKey } from './identity/holderChoice'

// The account's own did:key, kept in the account Space's dids collection
// (why there is one, and when it is used: src/lib/identity/holderChoice.ts).
// The collection holds key secrets, so it is end-to-end encrypted: declared
// with the edv descriptor (set-once; adopted if already present) and
// written through add(), which mints an opaque EDV id. A key is therefore
// found by its content, not its id: the collection is listed and each
// document decrypted. It holds the account's key, and one key for each
// credential claimed before there was an account key.

// Every key document in the dids collection, decrypted
export async function storedKeys(space: Space): Promise<StoredKey[]> {
  const dids = space.collection(DIDS_COLLECTION)
  const list = await dids.list().catch(() => null)
  const keys: StoredKey[] = []
  for (const item of list?.items ?? []) {
    const stored = await dids.resource(item.id).get().catch(() => null)
    if (stored && !(stored instanceof Blob) && typeof stored === 'object') {
      keys.push(stored as StoredKey)
    }
  }
  return keys
}

// A stored key document as a key that signs
export async function keyFrom(stored: StoredKey): Promise<Ed25519VerificationKey> {
  // The wallet's own two fields are not the key library's
  const { purpose, created, ...document } = stored
  void purpose
  void created
  return Ed25519VerificationKey.from(document as unknown as Parameters<typeof Ed25519VerificationKey.from>[0])
}

// The account's did:key and its key: the stored one, or a new one made and
// stored at the account's first claim.
export async function accountHolderKey(space: Space): Promise<{ did: string; key: Ed25519VerificationKey }> {
  const existing = pickHolderKey(await storedKeys(space))
  if (existing) {
    return { did: existing.controller as string, key: await keyFrom(existing) }
  }
  const key = await Ed25519VerificationKey.generate()
  const did = `did:key:${key.fingerprint()}`
  key.controller = did
  key.id = `${did}#${key.fingerprint()}`
  await ensureEncryptedCollection({ space, id: DIDS_COLLECTION, name: 'dids' })
  const exported = await key.export({ secretKey: true, includeContext: true })
  await space
    .collection(DIDS_COLLECTION)
    .add({ ...exported, purpose: HOLDER_KEY_PURPOSE, created: new Date().toISOString() } as unknown as ResourceData)
  // Another session may have made one at the same moment: read the keys
  // again and take the one every session settles on
  const settled = pickHolderKey(await storedKeys(space))
  if (settled && settled.controller !== did) {
    return { did: settled.controller as string, key: await keyFrom(settled) }
  }
  return { did, key }
}
