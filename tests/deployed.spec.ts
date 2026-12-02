import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { ACCOUNT_EMAIL, ACCOUNT_PASSPHRASE, DEPLOYED_URL, addThrough, capture, credentialCard, discardFromTrash, listedAfresh, logIn, logInWithPasskey, titled, trashCard, virtualAuthenticator } from './helpers/lcw';
import { packTar } from '../src/lib/tar';

// Smoke tests against a deployed instance. Opt-in: they run only when
// DEPLOYED_URL is set, so the regular local suite never touches production.
//
//   DEPLOYED_URL=https://lcw-sandbox.org REGISTRATION_CODE=... npx playwright test tests/deployed.spec.ts
//
// They run on an account of their own, which the run registers before the
// first test and deletes after the last (tests/global-setup.ts,
// tests/helpers/testAccount.ts; needs the deployment's registration code
// and AWS access to it). It holds the LCW Experience Badge, tagged
// University of Toronto.

test.skip(!DEPLOYED_URL, 'set DEPLOYED_URL to run the deployed smoke tests');

// Signing in on a browser with passkey support offers to add a passkey
// before continuing; the suite signs in with the passphrase alone, so the
// offer is marked dismissed for the account, as its "Not now" does.
test.beforeEach(async ({ page }) => {
  await page.addInitScript((email) => {
    localStorage.setItem(`lcw_passkey_offer_dismissed:${email.toLowerCase()}`, 'true');
  }, ACCOUNT_EMAIL);
});

test('logs in and lists the credentials with their tags', async ({ page }) => {
  const noise = capture(page);
  await logIn(page);
  try {
    // The header is the static product title now, not the space's name
    await expect(page.getByText('Digital Credentials Commons')).toBeVisible();
    await expect(page.getByText('Learner Credential Wallet').first()).toBeVisible();
    // The sidebar names the signed-in account
    await expect(page.getByTestId('signed-in-as')).toContainText(ACCOUNT_EMAIL);
    // The seeded credential's tag is a filter chip, and the credential a card
    await expect(page.getByRole('button', { name: /University of Toronto/ })).toBeVisible();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

test('verifies a credential from the deployed space', async ({ page }) => {
  const noise = capture(page);
  await logIn(page);
  try {
    // Open takes a card into the detail view: the summary, source and
    // verification side by side
    await credentialCard(page, 'LCW Experience Badge')
      .getByRole('button', { name: 'Open' }).click();
    await expect(page.getByText('Credential Source')).toBeVisible();
    // The verifier-plugin card: the verdict and the Tampering row of its
    // Details view. The demo issuer is on none of DCC's known registries that
    // a browser can read, and four on the list can't be read from a browser
    // at all, so "We couldn't confirm who issued this" is expected; the other
    // two are what it would say were those readable ("Genuine, but…") or the
    // issuer listed ("Verified"). The headline carries a visually hidden
    // severity prefix, so match the sentence, not the whole text.
    await expect(page.getByText(/We couldn't confirm who issued this|Genuine, but we can't confirm who issued it|Verified/).first())
      .toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Tampering')).toBeVisible();
    await expect(page.getByText('none detected')).toBeVisible();
    // The list itself loaded: whichever verdict, it isn't the one for a list
    // that never arrived.
    await expect(page.getByText(/list of known issuers didn't load/)).toHaveCount(0);
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

test('shares a credential to LinkedIn', async ({ page }) => {
  const noise = capture(page);
  await logIn(page);
  try {
    // Sharing goes through the credential detail view's buttons
    await credentialCard(page, 'LCW Experience Badge')
      .getByRole('button', { name: 'Open' }).click();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const modal = page.getByRole('dialog', { name: /^Share / });
    await expect(modal).toBeVisible();
    // The dialog first finds out who can see the credential
    await expect(modal.getByRole('group', { name: 'Who can see it' })).toHaveAttribute('aria-busy', 'false');
    // Record the URL at the moment the page calls window.open, instead of
    // opening a real popup: reading popup.url() after waitForEvent('page')
    // races LinkedIn's redirect to its login wall and fails intermittently.
    // The dialog opens a blank tab in the click and points it at the form
    // once the link exists; with the stub returning null it treats the tab
    // as blocked and opens the form URL itself, which the stub records.
    await page.evaluate(() => {
      (window as unknown as { __openedUrl?: string }).__openedUrl = undefined;
      window.open = ((url?: string | URL) => {
        if (url && String(url) !== '') {
          (window as unknown as { __openedUrl?: string }).__openedUrl = String(url);
        }
        return null;
      }) as typeof window.open;
    });
    await modal.getByRole('button', { name: 'LinkedIn' }).click();
    // While the credential is private the dialog asks before switching it to
    // Anyone with the link; once shared (as it stays between runs) it opens
    // the form at once. A nameless issuer would add one more question.
    for (const name of ['Switch and continue', 'Continue to LinkedIn']) {
      const button = modal.getByRole('button', { name });
      await button.waitFor({ state: 'visible', timeout: 3000 }).then(() => button.click(), () => undefined);
    }
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __openedUrl?: string }).__openedUrl))
      .toBeTruthy();
    const opened = await page.evaluate(() => (window as unknown as { __openedUrl?: string }).__openedUrl);
    const url = new URL(opened!);
    expect(`${url.origin}${url.pathname}`).toBe('https://www.linkedin.com/profile/add');
    expect(url.searchParams.get('startTask')).toBe('CERTIFICATION_NAME');
    expect(url.searchParams.get('name')).toBeTruthy();
    expect(url.searchParams.get('certUrl')).toContain('verifierplus.org');
    // The seeded credential carries an id short enough for LinkedIn's field,
    // so it reaches the form as the certification id.
    expect(url.searchParams.get('certId')).toBeTruthy();
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

test('My Credentials and the title link back to the list', async ({ page }) => {
  const noise = capture(page);
  await logIn(page);
  try {
    // At laptop width Add Credential sits beside the heading, not under it
    await expect(page.getByRole('button', { name: 'Add Credential' })).toBeVisible();
    const heading = await page.getByRole('heading', { name: 'My Credentials' }).boundingBox();
    expect((await page.getByRole('button', { name: 'Add Credential' }).boundingBox())?.y)
      .toBeLessThan((heading?.y ?? 0) + (heading?.height ?? 0));
    // Deep into a credential's detail view
    await credentialCard(page, 'LCW Experience Badge')
      .getByRole('button', { name: 'Open' }).click();
    await expect(page.getByText('Credential Source')).toBeVisible();

    // The alpha notice sits under the wallet's name on every page (#194)
    await expect(page.getByTestId('alpha-notice')).toHaveText('Alpha: an early test version. Everything is deleted when the alpha ends.');
    // At laptop width the links show in the sidebar, with no phone Menu button
    await expect(page.getByRole('button', { name: 'Menu' })).toBeHidden();
    // ...and the credential's actions stay in one row, not the phone's grid
    expect((await page.getByRole('button', { name: 'Back to list' }).boundingBox())?.y)
      .toBe((await page.getByRole('button', { name: 'Share', exact: true }).boundingBox())?.y);

    // The sidebar nav link resets to the list
    await page.getByRole('link', { name: 'My Credentials' }).click();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();

    // Back into the detail view, then the wallet title resets too
    await credentialCard(page, 'LCW Experience Badge')
      .getByRole('button', { name: 'Open' }).click();
    await expect(page.getByText('Credential Source')).toBeVisible();
    await page.getByRole('link', { name: /Digital Credentials Commons/ }).click();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

test('offers the welcome credential on first open after registration, with no browser-wallet step', async ({ page }) => {
  const noise = capture(page);
  // Simulate this browser having just registered the account
  await page.addInitScript((email) => {
    localStorage.setItem('lcw_welcome_pending', email);
  }, ACCOUNT_EMAIL);
  // The issuer's email is stood in for: the wallet asks its back end for
  // the account's grant for real, and the request that would send the email
  // is answered here, so no email goes out
  const notified: Record<string, unknown>[] = [];
  await page.route('**/workflows/*/notifications', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    notified.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ sent: true }) });
  });
  await page.goto(`${DEPLOYED_URL}/#/login`);
  await page.getByLabel('Email').fill(ACCOUNT_EMAIL);
  await page.getByLabel('Password').fill(ACCOUNT_PASSPHRASE);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  try {
    // The offer, with the name that goes on the credential. No prompt to
    // enable the browser wallet sits over it or follows it.
    const dialog = page.getByRole('dialog', { name: 'Welcome Credential' });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Enable Browser Wallet' })).toHaveCount(0);

    // The offer is still pending after a reload (nothing sent, nothing cleared)
    await page.reload();
    await expect(dialog).toBeVisible();

    // Issue my credential sends the email at once: the step that asked to
    // enable the browser wallet is gone
    await dialog.getByLabel('Name').fill('Deployed Test');
    await dialog.getByRole('button', { name: 'Issue my credential' }).click();
    await expect(dialog.getByRole('heading', { name: 'Check your email' })).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toContainText(ACCOUNT_EMAIL);
    // The button's name as the badge claim page shows it
    await expect(dialog).toContainText('choose Add to Learner Credential Web Wallet');
    await expect(page.getByText(/Enable your browser wallet/)).toHaveCount(0);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ name: 'Deployed Test', email: ACCOUNT_EMAIL });
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();

    // It is not offered again in this visit. Offered afresh (as at the next
    // sign-in), declining puts it away and the wallet is usable.
    await page.reload();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toHaveCount(0);
    await page.evaluate(() => sessionStorage.removeItem('lcw_badge_offer_dismissed'));
    await page.reload();
    await expect(dialog).toBeVisible();
    await page.getByRole('button', { name: 'No thanks' }).click();
    await expect(dialog).toBeHidden();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

// Each run adds one passkey credential here too (no rotation): the add from
// Settings is the path that runs after the CHAPI polyfill has loaded, which
// wraps navigator.credentials in a Proxy the browser refuses WebAuthn
// creation through unless the wallet reaches past it.
test('lists the sign-in credentials under Settings, and adds a passkey there', async ({ page }) => {
  const noise = capture(page);
  await virtualAuthenticator(page);
  await logIn(page);
  try {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Sign-in credentials' }).click();
    // The account signed in with its password, so that credential is
    // listed as the session's and cannot be removed from it
    const current = page.locator('[data-credential-current="true"]');
    await expect(current).toBeVisible();
    await expect(current).toContainText('Password');
    await expect(current).toContainText('This session');
    await expect(current.getByRole('button', { name: 'Remove' })).toHaveCount(0);
    // A passkey added from here, inside the app: the session continues on
    // it and the list names it as the session's
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByRole('status')).toContainText('Passkey added', { timeout: 60_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(current).toContainText('Passkey');
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

// The wallet cannot always see that the browser has dropped its
// registration with the wallet chooser (Safari deletes it after a week;
// src/lib/chapi.ts), so enabling again is offered whenever Settings shows
// Enabled. The chooser's own windows belong to another site, so the test
// answers the permission request where the wallet makes it.
test('offers to enable the browser wallet again while it shows Enabled', async ({ page }) => {
  // The wallet's own note of having been enabled in this browser
  await page.addInitScript(() => localStorage.setItem('lcw_chapi_registered', 'true'));
  await logIn(page);
  type Polyfilled = { credentialsPolyfill?: { permissions: { request: (desc: unknown) => Promise<{ state: string }> } } };
  // Signing in does not ask the wallet chooser's service anything: nobody is
  // prompted to enable the browser wallet, so the service is first loaded
  // when Settings opens and shows the state
  await expect(page.getByRole('dialog', { name: 'Enable Browser Wallet' })).toHaveCount(0);
  expect(await page.evaluate(() => Boolean((navigator as unknown as Polyfilled).credentialsPolyfill))).toBe(false);
  expect(page.frames().some((frame) => frame.url().startsWith('https://authn.io'))).toBe(false);

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Browser wallet: Enabled')).toBeVisible();
  await page.waitForFunction(() => Boolean((navigator as unknown as Polyfilled).credentialsPolyfill));
  await page.evaluate(() => {
    const asked: unknown[] = [];
    (window as unknown as { asked: unknown[] }).asked = asked;
    (navigator as unknown as Required<Polyfilled>).credentialsPolyfill.permissions.request = async (desc) => {
      asked.push(desc);
      return { state: 'granted' };
    };
  });
  await expect(page.getByText("If a website can't find your wallet, enable it again.")).toBeVisible();
  // Both actions, where there used to be Disable alone
  await expect(page.getByRole('button', { name: 'Disable browser wallet' })).toBeVisible();
  await page.getByRole('button', { name: 'Enable browser wallet again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Browser wallet enabled.' })).toBeVisible();
  // It asked the browser's wallet chooser to register the wallet again
  expect(await page.evaluate(() => (window as unknown as { asked: unknown[] }).asked)).toEqual([{ name: 'credentialhandler' }]);
  await expect(page.getByText('Browser wallet: Enabled')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

// A claim link (src/lib/claimLink.ts): an issuer's page sends the person to
// the wallet, which collects the credential itself, in the same window, and
// ends in the list. The issuer is stood in for here, at an address of its
// own; the wallet, its sign-in and its storage are the deployed ones.
test('a claim link collects a credential in this window and ends in the wallet', async ({ page }) => {
  const title = `Linked ${Date.now().toString(36)}`;
  const credential = JSON.parse((await titled(title)).toString());
  // The presentations the wallet sent the issuer
  const presented: { holder?: string; proof?: { challenge?: string; domain?: string; proofPurpose?: string } }[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
  await page.route('https://issuer-api.test/exchanges/*', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const body = (request.postDataJSON() ?? {}) as { verifiablePresentation?: (typeof presented)[number] };
    if (!body.verifiablePresentation) {
      // The exchange's first answer: what to prove. One exchange makes its
      // request out to another site than its own.
      const domain = request.url().endsWith('/elsewhere') ? 'https://another-site.test' : 'https://issuer-api.test';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: cors,
        body: JSON.stringify({
          verifiablePresentationRequest: { query: [{ type: 'DIDAuthentication', acceptedMethods: [{ method: 'web' }, { method: 'key' }] }], challenge: 'challenge-123', domain },
        }),
      });
      return;
    }
    presented.push(body.verifiablePresentation);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: cors,
      body: JSON.stringify({ verifiablePresentation: { '@context': ['https://www.w3.org/ns/credentials/v2'], type: ['VerifiablePresentation'], verifiableCredential: [credential] } }),
    });
  });
  // The link an issuer's page makes: the Learner Credential Wallet app's parameters
  const link = (exchange: string) =>
    `${DEPLOYED_URL}/#/request?issuer=${encodeURIComponent('https://issuer.test')}&vc_request_url=${encodeURIComponent(`https://issuer-api.test/exchanges/${exchange}`)}&challenge=from-the-link&auth_type=bearer`;

  // The page asks first, naming where the link says it is from and the
  // address the wallet would contact; nothing is contacted before Continue
  await page.goto(link('elsewhere'));
  await expect(page.getByRole('heading', { name: 'Add a credential to your wallet?' })).toBeVisible();
  await expect(page.getByText('issuer.test sent you here to collect a credential.')).toBeVisible();
  await expect(page.getByTestId('exchange-host')).toHaveText('issuer-api.test');
  expect(presented).toHaveLength(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();

  // This window has no session, so it confirms who is there, as the wallet
  // chooser's window does
  await page.getByLabel('Email').fill(ACCOUNT_EMAIL);
  await page.getByLabel('Password').fill(ACCOUNT_PASSPHRASE);
  await page.getByRole('button', { name: 'Continue with password' }).click();

  // An exchange whose request is made out to another site is refused: the
  // wallet signs only for the site the link had it contact
  await expect(page.getByRole('alert')).toHaveText(
    "The issuer's request names a different site than the one it came from, so we stopped. Go back to the issuer's page and try again.",
    { timeout: 60_000 },
  );
  expect(presented).toHaveLength(0);

  // Another link in the same window, now signed in: straight to collecting
  await page.goto(link('1'));
  await expect(page.getByRole('heading', { name: 'Add a credential to your wallet?' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText(`You received ${title}`)).toBeVisible({ timeout: 60_000 });
  // The wallet proved the account's did:key, for the challenge and the site
  // the exchange named (not the link's challenge, which is the app's)
  expect(presented).toHaveLength(1);
  expect(presented[0].holder).toMatch(/^did:key:/);
  expect(presented[0].proof).toMatchObject({ challenge: 'challenge-123', domain: 'https://issuer-api.test', proofPurpose: 'authentication' });

  // Save, and the person is in the wallet, which says what was added
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/#\/files$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'My Credentials' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: `Added to your wallet: ${title}.` })).toBeVisible();
  await expect(credentialCard(page, title)).toBeVisible({ timeout: 30_000 });
  // Nobody is asked to enable the browser wallet on arriving
  await expect(page.getByRole('dialog', { name: 'Enable Browser Wallet' })).toHaveCount(0);

  await trashCard(page, title);
  await discardFromTrash(page, [title]);
});

test('the register page asks about news and updates, unticked', async ({ page }) => {
  await page.goto(`${DEPLOYED_URL}/#/register`);
  const contact = page.getByLabel('Contact me with news and updates');
  await expect(contact).toBeVisible();
  await expect(contact).not.toBeChecked();
});

test('the register page takes the registration code from an invitation link', async ({ page }) => {
  await page.goto(`${DEPLOYED_URL}/#/register?code=LCW-FROMTHELINK`);
  const code = page.getByLabel('Registration code');
  await expect(code).toHaveValue('LCW-FROMTHELINK');
  // The field stays editable
  await code.fill('LCW-TYPED');
  await expect(code).toHaveValue('LCW-TYPED');
  await page.goto(`${DEPLOYED_URL}/#/login`);
  await page.goto(`${DEPLOYED_URL}/#/register`);
  await expect(page.getByLabel('Registration code')).toHaveValue('');
});

test('shows the contact choice under Settings, and changes it', async ({ page }) => {
  const noise = capture(page);
  await logIn(page);
  const open = async () => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Email updates' }).click();
    await expect(page.getByRole('heading', { name: 'Email updates' })).toBeVisible();
  };
  const choice = page.getByLabel('Contact me with news and updates');
  try {
    await open();
    await expect(choice).toBeVisible();
    const before = await choice.isChecked();
    // Changed, saved, and still changed when the page reads it back
    await choice.setChecked(!before);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toContainText('Saved');
    await page.reload();
    // The reload lands back on Email updates with the Settings menu already
    // open, so clicking Settings here would close it.
    await expect(page.getByRole('heading', { name: 'Email updates' })).toBeVisible();
    await expect(choice).toBeChecked({ checked: !before });
    // The account's choice as it was
    await choice.setChecked(before);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toContainText('Saved');
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

// The flows that need a remembered session (a session signed in with a
// passkey signs as the account and stays signed in) share
// one browser context, which adds one passkey credential and one enrolled
// client to the account. They are not removed here (the credentials script
// covers removal): the whole account is deleted when the run ends.
test.describe('with a passkey', () => {
  test.describe.configure({ mode: 'serial' });
  let context: BrowserContext;
  let page: Page;
  let noise: string[] = [];

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();
    noise = capture(page);
    // The password sign-in offers a passkey; adding one makes this browser
    // a remembered client of the account
    await logInWithPasskey(page);
    await expect(page.getByTestId('signed-in-as')).toContainText(ACCOUNT_EMAIL);
  });

  test.afterAll(async () => {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
    await context?.close();
  });

  test('lists this browser under Connected wallets', async () => {
    // The passkey sign-in enrolled this browser as a client of the account:
    // the list names it and marks it as the current one, which cannot
    // disconnect itself
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Connected wallets' }).click();
    const own = page.locator('[data-wallet-current="true"]');
    await expect(own).toBeVisible({ timeout: 30_000 });
    await expect(own).toContainText('Learner Credential Wallet');
    await expect(own).toContainText('This browser');
    await expect(own.getByRole('button', { name: 'Disconnect' })).toHaveCount(0);
    // Issue #273: the connect-code box names no other wallet product
    await expect(page.getByLabel('Connect code')).toHaveAttribute('placeholder', 'Paste the connect code here');
  });

  // A remembered session reads and writes through a local replica of the
  // Space, which pws-sync keeps in step with it: a credential added here is
  // pushed, so a password session (which reads the Space directly) lists
  // it; one added there is pulled at the replica's next poll, and the list
  // refreshes by itself; the Trash flow runs through it; and the deletions
  // reach the Space.
  test('keeps the list in step with the Space through the local replica', async ({ browser }) => {
    test.setTimeout(420_000);
    const stamp = Date.now();
    const here = `Replica test ${stamp} added here`;
    const there = `Replica test ${stamp} added elsewhere`;
    await page.getByRole('link', { name: 'My Credentials' }).click();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();
    await addThrough(page, here);

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    const otherNoise = capture(otherPage);
    try {
      await logIn(otherPage);
      // The push runs a few seconds behind the add
      await expect.poll(() => listedAfresh(otherPage, here), { timeout: 90_000, intervals: [5_000] }).toBe(true);
      await addThrough(otherPage, there);
      // Pulled at the replica's next poll (every 30 s), with no navigation here
      await expect(credentialCard(page, there)).toBeVisible({ timeout: 120_000 });

      await trashCard(page, here);
      await trashCard(page, there);
      await discardFromTrash(page, [here, there]);
      await expect.poll(async () => !(await listedAfresh(otherPage, here)) && !(await listedAfresh(otherPage, there)), { timeout: 90_000, intervals: [5_000] }).toBe(true);
    } finally {
      if (otherNoise.length) {
        console.log(`--- browser noise (password session) ---\n${otherNoise.join('\n')}`);
      }
      await other.close();
    }
  });

  test('the passkey keeps this browser signed in until it is forgotten', async () => {
    // A tab with no session of its own (the session lives in sessionStorage,
    // cleared here as a new tab starts without one, then a fresh document
    // loaded, as a new tab would): the remembered browser offers the passkey
    // instead of the login form, and its tap opens the account. The same tab
    // is reused because a virtual authenticator is bound to its tab, and only
    // this one holds the passkey.
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${DEPLOYED_URL}/#/files`);
    await page.reload();
    await page.getByRole('button', { name: 'Continue with passkey' }).click();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();
    await expect(page.getByTestId('signed-in-as')).toContainText(ACCOUNT_EMAIL);

    // Forgetting the browser drops its record: a fresh tab asks to sign in
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Sign-in credentials' }).click();
    await page.getByRole('button', { name: 'Forget this browser' }).click();
    await expect(page.getByRole('status')).toContainText('no longer keeps you signed in');
    const third = await context.newPage();
    await third.goto(`${DEPLOYED_URL}/#/files`);
    await expect(third.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await third.close();
  });
});

// Settings → Download my data: the tar is read back, and the seeded credential
// is found decrypted under the account space's folder and its collection's.
test('downloads every document unencrypted as one tar, and imports it back', async ({ page }) => {
  // The download, two imports and the clean-up each wait on the Space
  test.setTimeout(300_000);
  const noise = capture(page);
  await logIn(page);
  try {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Download my data' }).click();
    const dialog = page.getByRole('dialog', { name: 'Download my data' });
    await expect(dialog.getByText('not encrypted')).toBeVisible();
    // Issue #273: the description uses the words the wallet shows
    await expect(dialog).toContainText("of what's in your wallet: your credentials and their tags, your trash, and your activity history.");
    await expect(dialog).not.toContainText(/\bspaces?\b|\bcollections?\b/i);
    const downloading = page.waitForEvent('download', { timeout: 60_000 });
    await dialog.getByRole('button', { name: 'Download' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^lcw-data-\d{4}-\d{2}-\d{2}\.tar$/);
    await expect(dialog.getByTestId('export-done')).toBeVisible({ timeout: 60_000 });
    const bytes = new Uint8Array(await readFile((await download.path())!));
    const entries = readTar(bytes);
    const names = entries.map((e) => e.name);
    expect(names[0]).toBe('manifest.json');
    const manifest = JSON.parse(new TextDecoder().decode(entries[0].bytes));
    expect(manifest.format).toBe('lcw-data-export/1');
    expect(manifest.account).toBe(ACCOUNT_EMAIL);
    expect(manifest.problems).toEqual([]);
    // No account collection, holder key or public copy reaches the file
    expect(names.filter((n) => /\/(id|account|dids|public|public-credentials|key-map|unlock-methods|connections|inbox|app-keys)\//.test(n))).toEqual([]);
    // The seeded credential, decrypted, under its space folder and the
    // private-credentials collection
    const badge = entries.find(
      (e) => /\/private-credentials\/[^/]+\.json$/.test(e.name) && new TextDecoder().decode(e.bytes).includes('LCW Experience Badge')
    );
    expect(badge, names.join('\n')).toBeTruthy();
    // The plain credential is there, not its encrypted envelope
    const credential = JSON.parse(new TextDecoder().decode(badge!.bytes));
    expect(credential.jwe).toBeUndefined();
    expect(credential.type).toContain('VerifiableCredential');
    // The seeded credential's tag travels in the manifest
    const folder = badge!.name.slice(0, badge!.name.lastIndexOf('/'));
    const tagged = manifest.spaces.flatMap((s: { folder: string; collections: { folder: string; tags?: Record<string, string[]> }[] }) =>
      s.collections.filter((c) => `${s.folder}/${c.folder}` === folder).map((c) => c.tags?.[badge!.name.slice(folder.length + 1)])
    );
    expect(tagged).toEqual([['University of Toronto']]);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    // The same file, imported back: everything in it is there already
    await page.getByRole('button', { name: 'Import my data' }).click();
    const importing = page.getByRole('dialog', { name: 'Import my data' });
    await importing.locator('input[type="file"]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/x-tar', buffer: Buffer.from(bytes) });
    await expect(importing.getByTestId('import-summary')).toContainText(/holds \d+ credential/);
    await importing.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(importing.getByTestId('import-done')).toContainText('Added 0 credentials', { timeout: 60_000 });
    await importing.getByRole('button', { name: 'Done' }).click();
    await expect(importing).toBeHidden();

    // A file saved from another account, holding a credential this one does
    // not: the credential is added, with its tag
    const title = `Imported ${Date.now()}`;
    const crafted = packTar([
      {
        name: 'manifest.json',
        bytes: new TextEncoder().encode(
          JSON.stringify({
            format: 'lcw-data-export/1',
            exportedAt: new Date().toISOString(),
            account: 'someone@example.org',
            spaces: [{ folder: 'Elsewhere', id: 'x', url: 'https://example.org/space/x', types: ['Space'], collections: [{ folder: 'private-credentials', id: 'private-credentials', encrypted: true, documents: 1, tags: { 'one.json': ['Imported'] } }] }],
            excludedCollections: [],
            problems: [],
          })
        ),
      },
      { name: 'Elsewhere/private-credentials/one.json', bytes: await titled(title) },
    ]);
    await page.getByRole('button', { name: 'Import my data' }).click();
    const again = page.getByRole('dialog', { name: 'Import my data' });
    await again.locator('input[type="file"]').setInputFiles({ name: 'elsewhere.tar', mimeType: 'application/x-tar', buffer: Buffer.from(crafted) });
    await expect(again.getByTestId('import-summary')).toContainText('holds 1 credential');
    await expect(again.getByTestId('import-summary')).toContainText('another account');
    await again.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(again.getByTestId('import-done')).toContainText('Added 1 credential', { timeout: 60_000 });
    await again.getByRole('button', { name: 'Done' }).click();
    await expect(credentialCard(page, title)).toBeVisible({ timeout: 30_000 });
    await expect(credentialCard(page, title)).toContainText('Imported');
    await trashCard(page, title);
    await discardFromTrash(page, [title]);
  } finally {
    if (noise.length) {
      console.log(`--- browser noise ---\n${noise.join('\n')}`);
    }
  }
});

// A minimal ustar reader for the download test: name and bytes per file entry.
function readTar(bytes: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const entries: { name: string; bytes: Uint8Array }[] = [];
  const text = (b: Uint8Array) => new TextDecoder().decode(b).replace(/\0.*$/s, '');
  let at = 0;
  while (at + 512 <= bytes.length) {
    const block = bytes.subarray(at, at + 512);
    if (block.every((b) => b === 0)) {
      break;
    }
    const prefix = text(block.subarray(345, 500));
    const name = (prefix ? `${prefix}/` : '') + text(block.subarray(0, 100));
    const size = parseInt(text(block.subarray(124, 136)).trim() || '0', 8);
    if (text(block.subarray(156, 157)) !== '5') {
      entries.push({ name, bytes: bytes.slice(at + 512, at + 512 + size) });
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

// A phone (#177): the page fits the screen, and the sidebar's links fold away
// behind a Menu button that folds them away again once one is followed
test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('fits the screen, with the links behind Menu', async ({ page }) => {
    await logIn(page);
    await expect(page.getByRole('button', { name: /University of Toronto/ })).toBeVisible();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(await fits()).toBe(true);
    // The alpha notice shows in the title bar while the menu is folded (#194)
    await expect(page.getByTestId('alpha-notice')).toBeVisible();
    await expect(page.getByTestId('alpha-notice')).toHaveText('Alpha: an early test version. Everything is deleted when the alpha ends.');
    // The title bar spans the screen, not the laptop sidebar's 240px
    expect((await page.locator('aside').boundingBox())?.width).toBe(375);

    // An icon rather than a word, in a 44px tap target: three lines while
    // folded, an X while open
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu).toHaveText('');
    const box = await menu.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await expect(menu.locator('svg')).toBeVisible();
    await expect(menu.locator('path')).not.toHaveCSS('stroke', 'none');
    const icon = () => menu.locator('path').getAttribute('d');
    const folded = await icon();
    // Screen readers hear the same name, "Menu", with collapsed or expanded
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('link', { name: 'My Credentials' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeHidden();
    await menu.click();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeVisible();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(await icon()).not.toBe(folded);
    await page.getByRole('link', { name: 'My Credentials' }).click();
    await expect(credentialCard(page, 'LCW Experience Badge')).toBeVisible();
    await expect(page.getByRole('link', { name: 'My Credentials' })).toBeHidden();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(await icon()).toBe(folded);
    expect(await fits()).toBe(true);
  });

  // A mobile browser widens the page to fit anything wider than the screen,
  // and a dialog then centres in that wider page, partly off screen. A desktop
  // browser at the same size doesn't, so these checks run as a mobile one, and
  // measure against the screen's 375px, not the widened page, reading the
  // page's own layout (getBoundingClientRect).
  test.describe('in a mobile browser', () => {
    test.use({ isMobile: true, hasTouch: true });

    // The title takes its own line and the actions sit in a grid under it
    test('a credential page fits, with its actions and dialogs on screen', async ({ page }) => {
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= 375);
      const rect = (locator: Locator) => locator.evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return { left, right, top, bottom };
      });
      await logIn(page);
      await credentialCard(page, 'LCW Experience Badge')
        .getByRole('button', { name: 'Open' }).click();
      await expect(page.getByText('Credential Source')).toBeVisible();
      expect(await fits()).toBe(true);
      const heading = page.getByRole('heading', { name: 'LCW Experience Badge' });
      const title = await rect(heading);
      for (const name of ['Share', 'Delete', 'Back to list']) {
        const button = await rect(page.getByRole('button', { name, exact: true }));
        expect(button.right).toBeLessThanOrEqual(375);
        // Below the title, not squeezed beside it, with its label on one line
        // (38px; a wrapped label makes it 58px or more)
        expect(button.top).toBeGreaterThanOrEqual(title.bottom);
        expect(button.bottom - button.top).toBeLessThan(44);
      }
      // Centred on the screen, not in a page wider than it
      await page.getByRole('button', { name: 'Share', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      const dialog = await rect(page.getByRole('dialog'));
      expect((dialog.left + dialog.right) / 2).toBeCloseTo(187.5, 0);

      // A title with no spaces (one long word, or a URL) breaks to fit too.
      // Close the dialog (its backdrop closes it), then lengthen the title
      // in the page only; nothing is stored.
      await page.locator('[role="dialog"]').evaluate((el) => el.parentElement?.click());
      await expect(page.getByRole('dialog')).toBeHidden();
      await heading.evaluate((h) => { h.textContent = 'CertificateOfCompletionInAdvancedCredentialing2026'; });
      expect(await fits()).toBe(true);
    });
  });

  // The heading takes its own line and the list's action goes under it,
  // instead of the two squeezing each other off the screen
  test('the list page fits, with Add Credential under the heading', async ({ page }) => {
    await logIn(page);
    const add = page.getByRole('button', { name: 'Add Credential' });
    await expect(add).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const heading = await page.getByRole('heading', { name: 'My Credentials' }).boundingBox();
    const button = await add.boundingBox();
    expect(button!.y).toBeGreaterThanOrEqual(heading!.y + heading!.height);
    expect(button!.x + button!.width).toBeLessThanOrEqual(375);
    // The tag chips wrap onto further lines rather than widen the page
    await expect(page.getByRole('button', { name: /University of Toronto/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
