import * as polyfill from 'credential-handler-polyfill';
import * as WebCredentialHandler from 'web-credential-handler';

const CREDENTIAL_HANDLER = { name: 'credentialhandler' };

type Permissions = {
  query: (desc: { name: string }) => Promise<{ state: string }>;
  revoke: (desc: { name: string }) => Promise<{ state: string }>;
};

function permissions(): Permissions {
  return (navigator as unknown as { credentialsPolyfill: { permissions: Permissions } })
    .credentialsPolyfill.permissions;
}

// The wallet cannot always see whether the browser still holds its
// registration. The registration is written by the mediator's own page (the
// window that Enable browser wallet opens), and a website's wallet chooser
// reads it there. The silent permission query, though, runs in the
// mediator's hidden frame inside this page, and some browsers keep that
// frame's storage apart from the mediator's own page (Safari always does),
// so the query can say "prompt" while the wallet is registered. This
// browser-local note of a registration made through this app is what the
// wallet goes by when the query does not say granted.
//
// The note can outlast the registration. Safari deletes a site's stored
// data after seven days of use without a visit to that site, the mediator's
// included, and this note stays for as long as the wallet is visited. The
// chooser then lists no wallet ("your browser has unregistered your
// credential wallet") while the wallet shows Enabled, so Settings offers
// enabling again whenever it shows Enabled: registerWallet puts the
// registration back, and does nothing where it is still there.
const REGISTERED_KEY = 'lcw_chapi_registered';

// Registers this wallet with the browser's credential mediator (CHAPI), so
// issuer pages can offer it as a wallet choice. The handler URL and enabled
// types come from public/manifest.json.
export async function registerWallet() {
  await polyfill.loadOnce();
  await WebCredentialHandler.installHandler();
  localStorage.setItem(REGISTERED_KEY, 'true');
}

// Removes the wallet registration by revoking the credentialhandler permission.
export async function unregisterWallet() {
  await polyfill.loadOnce();
  await permissions().revoke(CREDENTIAL_HANDLER);
  localStorage.removeItem(REGISTERED_KEY);
}

// Whether this wallet is registered with the browser, as far as the wallet
// can tell: the permission query when it positively says granted, else the
// local note of a registration made here. (A registration the browser has
// deleted, or one removed in the wallet chooser's own list, keeps showing
// Enabled here: see the note above.)
export async function isWalletEnabled(): Promise<boolean> {
  try {
    await polyfill.loadOnce();
    const status = await permissions().query(CREDENTIAL_HANDLER);
    if (status.state === 'granted') {
      localStorage.setItem(REGISTERED_KEY, 'true');
      return true;
    }
  } catch {
    // fall through to the local record
  }
  return localStorage.getItem(REGISTERED_KEY) === 'true';
}
