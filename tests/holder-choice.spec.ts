import { test, expect } from '@playwright/test';
import { acceptedMethodsOf, chooseHolder, holderToProve, pickHolderKey, unprovenReasons, HOLDER_KEY_PURPOSE } from '../src/lib/identity/holderChoice';

// Node-side checks of the rules for the identifier a credential is issued
// to and proven with (src/lib/identity/holderChoice.ts); no browser
// involved. tests/scripts/holder-key.ts runs the same rules against the
// deployed issuer and a real account.

const request = (acceptedMethods?: unknown) => ({ query: [{ type: 'QueryByExample' }, { type: 'DIDAuthentication', ...(acceptedMethods !== undefined && { acceptedMethods }) }] });

test('reads the methods an issuer accepts, however they are written', () => {
  expect(acceptedMethodsOf(request([{ method: 'web' }, { method: 'key' }]))).toEqual(['web', 'key']);
  expect(acceptedMethodsOf(request(['did:key', 'did:webvh']))).toEqual(['key', 'webvh']);
  expect(acceptedMethodsOf(request())).toEqual([]);
  expect(acceptedMethodsOf({ query: { type: 'DIDAuth', acceptedMethods: [{ method: 'key' }] } })).toEqual(['key']);
  expect(acceptedMethodsOf(undefined)).toEqual([]);
});

test("answers with the account's did:key wherever the issuer takes one, whatever the session", () => {
  for (const kind of ['transient', 'remembered', undefined] as const) {
    expect(chooseHolder(['web', 'key'], kind)).toEqual({ use: 'key' });
    expect(chooseHolder(['key'], kind)).toEqual({ use: 'key' });
    expect(chooseHolder(['webvh', 'web', 'key'], kind)).toEqual({ use: 'key' });
    // An issuer that names no methods is answered as one that takes a did:key
    expect(chooseHolder([], kind)).toEqual({ use: 'key' });
  }
});

test('an issuer that takes no did:key gets an account DID, from a session opened with a passkey only', () => {
  expect(chooseHolder(['web'], 'remembered')).toEqual({ use: 'account', method: 'web' });
  expect(chooseHolder(['web', 'webvh'], 'remembered')).toEqual({ use: 'account', method: 'webvh' });
  expect(chooseHolder(['webvh'], 'remembered')).toEqual({ use: 'account', method: 'webvh' });
  // A password session cannot sign as the account, so it cannot claim there
  expect(chooseHolder(['web'], 'transient')).toEqual({ use: 'none', why: 'needs-passkey' });
  expect(chooseHolder(['webvh', 'web'], undefined)).toEqual({ use: 'none', why: 'needs-passkey' });
  // Methods the wallet has none of
  expect(chooseHolder(['jwk', 'ion'], 'remembered')).toEqual({ use: 'none', why: 'no-method' });
  expect(chooseHolder(['jwk'], 'transient')).toEqual({ use: 'none', why: 'no-method' });
});

test("finds the account's key among the stored ones: the marked one, the earliest made", () => {
  const key = (did: string, created?: string, purpose: unknown = HOLDER_KEY_PURPOSE) => ({ controller: did, ...(created && { created }), purpose, secretKeyMultibase: 'z…' });
  // The keys of credentials claimed before there was an account key carry no mark
  const old = { controller: 'did:key:z6MkOld', secretKeyMultibase: 'z…' };
  expect(pickHolderKey([])).toBeNull();
  expect(pickHolderKey([old])).toBeNull();
  const account = key('did:key:z6MkAccount', '2026-12-02T10:00:00.000Z');
  expect(pickHolderKey([old, account])).toBe(account);
  // Two sessions that each made one settle on the same: the earliest, then the smaller DID
  const later = key('did:key:z6MkA', '2026-12-02T10:00:05.000Z');
  expect(pickHolderKey([later, account])).toBe(account);
  expect(pickHolderKey([account, later])).toBe(account);
  const sameMoment = key('did:key:z6MkAaa', '2026-12-02T10:00:00.000Z');
  expect(pickHolderKey([account, sameMoment])).toBe(sameMoment);
  expect(pickHolderKey([sameMoment, account])).toBe(sameMoment);
  // A marked document that is not a whole key record is passed over
  expect(pickHolderKey([key('did:key:z6MkNoTime'), key('did:web:example.org', '2026-12-01T00:00:00.000Z'), { purpose: HOLDER_KEY_PURPOSE, created: '2026-12-01T00:00:00.000Z' }, key('did:key:z6MkOther', '2026-12-01T00:00:00.000Z', 'something-else')])).toBeNull();
});

test('a presentation proves the identifier that covers the most selected credentials, of those the wallet can sign for', () => {
  const web = 'did:web:wallet.example:space:abc:id';
  const key = 'did:key:z6MkAccount';
  const mine = new Set([key, web]);
  const canSignFor = (did: string) => mine.has(did);
  expect(holderToProve([key, key], canSignFor)).toBe(key);
  // Not the first selected: the one most were issued to
  expect(holderToProve([web, key, key], canSignFor)).toBe(key);
  expect(holderToProve(['did:key:z6MkSomeoneElse', 'did:key:z6MkSomeoneElse', key], canSignFor)).toBe(key);
  // Two that cover as many: the one selected earliest
  expect(holderToProve(['did:key:z6MkSomeoneElse', undefined, web, key], canSignFor)).toBe(web);
  expect(holderToProve([key, web], canSignFor)).toBe(key);
  // None it can sign for
  expect(holderToProve(['did:key:z6MkSomeoneElse', undefined], canSignFor)).toBeUndefined();
  expect(holderToProve([], canSignFor)).toBeUndefined();
});

test('says which selected credentials the proof does not cover, and why', () => {
  const web = 'did:web:wallet.example:space:abc:id';
  const ownedByAccount = (did: string) => did === web;
  const key = 'did:key:z6MkAccount';
  // Everything issued to the one identifier: nothing unproven
  expect(unprovenReasons({ subjects: [key, key, key], proven: key, ownedByAccount, sessionKind: 'transient' })).toEqual([null, null, null]);
  // One proof covers one identifier; a credential that names none has nothing to prove
  expect(unprovenReasons({ subjects: [key, 'did:key:z6MkEarlierClaim', web, undefined], proven: key, ownedByAccount, sessionKind: 'remembered' })).toEqual([null, 'other-identifier', 'other-identifier', null]);
  // Nothing the wallet can sign for: the account's own DID needs a passkey session; another identifier has no key here
  expect(unprovenReasons({ subjects: [web, 'did:key:z6MkSomeoneElse', undefined], proven: undefined, ownedByAccount, sessionKind: 'transient' })).toEqual(['needs-passkey', 'no-key', null]);
  expect(unprovenReasons({ subjects: [web], proven: undefined, ownedByAccount, sessionKind: undefined })).toEqual(['needs-passkey']);
  // (A passkey session signs for the account's DID, so it is then the proven one)
  expect(unprovenReasons({ subjects: [web, key], proven: web, ownedByAccount, sessionKind: 'remembered' })).toEqual([null, 'other-identifier']);
});
