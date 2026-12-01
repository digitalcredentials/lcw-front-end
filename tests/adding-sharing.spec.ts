import { test, expect, type Locator, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import { ACCOUNT_EMAIL, DEPLOYED_URL, addThrough, credentialCard, discardFromTrash, logIn, titled, trashCard } from './helpers/lcw';

// The ways of adding a credential, the Share dialog beyond LinkedIn, and
// the refusals at sign-in and registration, against a deployed wallet.
// Opt-in, as tests/deployed.spec.ts is: they run only when DEPLOYED_URL is
// set, on the run's own account (tests/global-setup.ts), which is deleted
// after the last test.
//
//   DEPLOYED_URL=https://lcw-sandbox.org REGISTRATION_CODE=... npx playwright test tests/adding-sharing.spec.ts
//
// Every test that adds a credential gives it a title of its own and deletes
// it afterwards, so the tests don't depend on each other or on
// deployed.spec.ts, which shares the account when both run together.

test.skip(!DEPLOYED_URL, 'set DEPLOYED_URL to run the tests against a deployed wallet');

const unique = (label: string) => `${label} ${Date.now().toString(36)}`;

async function openAddDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Add Credential' }).click();
  return page.getByRole('dialog', { name: 'Add Credential' });
}

// Confirms the dialog's staged credential and waits for its card
async function addStaged(page: Page, modal: Locator, title: string) {
  await modal.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(modal).toBeHidden({ timeout: 30_000 });
  await expect(credentialCard(page, title)).toBeVisible();
}

// Deletes the credential for good, from wherever the test left the page
async function remove(page: Page, title: string) {
  await page.goto(`${DEPLOYED_URL}/#/settings/credentials`);
  await page.goto(`${DEPLOYED_URL}/#/files`);
  await expect(credentialCard(page, title)).toBeVisible({ timeout: 30_000 });
  await trashCard(page, title);
  await discardFromTrash(page, [title]);
}

test.describe('adding a credential', () => {
  test.setTimeout(120_000);
  test('from a picked file', async ({ page }) => {
    const title = unique('Picked');
    await logIn(page);
    const modal = await openAddDialog(page);

    const chooser = page.waitForEvent('filechooser');
    await modal.getByRole('button', { name: 'Choose File' }).click();
    await (await chooser).setFiles({ name: 'PickedUpload.json', mimeType: 'application/json', buffer: await titled(title) });

    // Picking a file stages it: the name field takes the file's name (still
    // editable) and the JSON fills the editor
    await expect(modal.getByLabel('Name')).toHaveValue('PickedUpload.json');
    await expect(modal.locator('.cm-content')).toContainText(title);
    await addStaged(page, modal, title);
    await remove(page, title);
  });

  test('from pasted JSON under a chosen name', async ({ page }) => {
    const title = unique('Pasted');
    await logIn(page);
    const modal = await openAddDialog(page);

    // Add stays off until there is both JSON and a name
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
    await modal.locator('.cm-content').fill((await titled(title)).toString());
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
    await modal.getByLabel('Name').fill('PastedUpload.json');
    await addStaged(page, modal, title);
    await remove(page, title);
  });

  test('from a file dropped onto the drop zone', async ({ page }) => {
    const title = unique('Dropped');
    await logIn(page);
    const modal = await openAddDialog(page);

    const dataTransfer = await page.evaluateHandle((content) => {
      const dt = new DataTransfer();
      dt.items.add(new File([content], 'DraggedUpload.json', { type: 'application/json' }));
      return dt;
    }, (await titled(title)).toString());
    await modal.getByTestId('credential-drop-zone').dispatchEvent('drop', { dataTransfer });

    await expect(modal.getByLabel('Name')).toHaveValue('DraggedUpload.json');
    await addStaged(page, modal, title);
    await remove(page, title);
  });

  // A QR image can carry the credential JSON itself, a URL that serves it,
  // or a CBOR-LD-encoded presentation (the VP1- format the LCW mobile
  // wallet uses)
  async function stageQrImage(modal: Locator, content: string) {
    const buffer = await QRCode.toBuffer(content, { width: 480, margin: 2 });
    await modal.locator('input[type=file]').setInputFiles({ name: 'credential-qr.png', mimeType: 'image/png', buffer });
  }

  test('from a QR image containing JSON', async ({ page }) => {
    const title = unique('Scanned');
    await logIn(page);
    const modal = await openAddDialog(page);

    // Small enough for a QR code: unsigned, so it is added but would not verify
    await stageQrImage(modal, JSON.stringify({
      '@context': 'https://www.w3.org/2018/credentials/v1',
      type: 'VerifiableCredential',
      name: title,
      credentialSubject: { id: 'did:example:embedded-json-qr' },
    }));

    // Scanning stages the decoded credential with a generated, editable name
    await expect(modal.locator('.cm-content')).toContainText('did:example:embedded-json-qr');
    await expect(modal.getByLabel('Name')).toHaveValue(/^scanned-/);
    await addStaged(page, modal, title);
    await remove(page, title);
  });

  test('a QR image containing a URL stages the credential it serves', async ({ page }) => {
    await logIn(page);
    const modal = await openAddDialog(page);

    await stageQrImage(
      modal,
      'https://digitalcredentials.github.io/vc-test-fixtures/verifiableCredentials/v1/bothSignatureTypes/didKey/fourRegistry-noStatus-noExpiry.json',
    );

    await expect(modal.locator('.cm-content')).toContainText('VerifiableCredential', { timeout: 15_000 });
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeEnabled();
  });

  test('a CBOR-LD (VP1) QR image stages its presentation', async ({ page }) => {
    // Pre-encoded with @digitalcredentials/vpqr: a presentation holding one
    // credential whose subject is did:example:qr-test-subject
    const vp1 = 'VP1-B3ECQDIYACEMHIGDODB6KKAARDB2BQ3AYQKQRQ4DYDNSGSZB2MV4GC3LQNRSTU4LSFV2GK43UFVZXKYTKMVRXIGEIDJVLDRIADCGIEGIEAFMCF3IBKVK44ICANKL4FEWA54S6YF4GITMGJYFVIA55GT4QJZGYAM7V6GHA';
    await logIn(page);
    const modal = await openAddDialog(page);

    await stageQrImage(modal, vp1);

    await expect(modal.locator('.cm-content')).toContainText('did:example:qr-test-subject');
    await expect(modal.locator('.cm-content')).toContainText('VerifiablePresentation');
  });

  test('an image with no QR code says so and stages nothing', async ({ page }) => {
    await logIn(page);
    const modal = await openAddDialog(page);

    // A 1x1 PNG
    const blank = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await modal.locator('input[type=file]').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: blank });

    await expect(modal.getByRole('alert')).toBeVisible();
    await expect(modal.getByLabel('Name')).toHaveValue('');
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  });

  test('invalid JSON is flagged and blocks adding', async ({ page }) => {
    await logIn(page);
    const modal = await openAddDialog(page);

    await modal.locator('.cm-content').fill('{"type": ["VerifiablePresentation"');
    await modal.getByLabel('Name').fill('bad.json');

    // The editor marks the parse error as it is typed, and Add stays off
    // until the JSON parses
    await expect(modal.locator('.cm-lint-marker-error').first()).toBeVisible();
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();

    await modal.locator('.cm-content').fill('{"type": ["VerifiablePresentation"]}');
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeEnabled();
  });

  test('JSON that holds no credential is refused in plain words', async ({ page }) => {
    await logIn(page);
    const modal = await openAddDialog(page);

    await modal.locator('.cm-content').fill('{"type": ["VerifiablePresentation"]}');
    await modal.getByLabel('Name').fill('empty.json');
    await modal.getByRole('button', { name: 'Add', exact: true }).click();

    await expect(modal.getByRole('alert')).toHaveText("We couldn't read empty.json. Check that it's a credential file.");
  });
});

// The Share dialog. Each test shares a credential of its own, added private.
const VERIFIER_PREFIX = 'https://verifierplus.org/#verify?vc=';

async function openShareDialog(page: Page, title: string): Promise<Locator> {
  await credentialCard(page, title).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const modal = page.getByRole('dialog', { name: /^Share / });
  await expect(modal).toBeVisible();
  // The dialog first finds out who can see the credential
  await expect(modal.getByRole('group', { name: 'Who can see it' })).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
  return modal;
}

function option(modal: Locator, name: 'Only you' | 'Anyone with the link'): Locator {
  return modal.getByRole('group', { name: 'Who can see it' }).getByRole('button', { name });
}

// The address of the public copy, read off the readable link the dialog shows
async function directLink(modal: Locator): Promise<string> {
  const readable = await modal.getByLabel('Link to share').inputValue();
  expect(readable.startsWith(VERIFIER_PREFIX)).toBe(true);
  return readable.slice(VERIFIER_PREFIX.length);
}

test.describe('sharing', () => {
  // Signing in, adding, sharing and deleting, all against the live server
  test.setTimeout(180_000);
  let title: string;

  test.beforeEach(async ({ page }) => {
    title = unique('Shared');
    await logIn(page);
    await addThrough(page, title);
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await remove(page, title);
  });

  test('shares a credential, and taking the link down stops the link working', async ({ page }) => {
    const modal = await openShareDialog(page, title);

    // It starts private
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');
    await expect(modal).toContainText("Sending switches it to Anyone with the link. We'll ask first.");
    await expect(modal.getByLabel('Link to share')).toHaveCount(0);

    // Choosing Anyone with the link shares it straight away
    await option(modal, 'Anyone with the link').click();
    await expect(modal.getByRole('status').filter({ hasText: 'Anyone with the link can now see it.' })).toBeVisible({ timeout: 30_000 });
    await expect(option(modal, 'Anyone with the link')).toHaveAttribute('aria-pressed', 'true');
    const first = await directLink(modal);
    await expect(modal.getByText('Direct link to the credential file')).toBeVisible();

    // The link works with no authorization, and serves the credential
    const res = await page.request.get(first);
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain(title);

    // Reopening the dialog finds the same link
    await modal.getByRole('button', { name: 'Close' }).click();
    await expect(modal).toBeHidden();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(option(modal, 'Anyone with the link')).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    expect(await directLink(modal)).toBe(first);

    // Only you asks first; Keep the link changes nothing
    await option(modal, 'Only you').click();
    await expect(modal).toContainText('Switch to Only you and take the link down?');
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'false');
    await modal.getByRole('button', { name: 'Keep the link' }).click();
    await expect(modal).not.toContainText('take the link down?');
    expect(await directLink(modal)).toBe(first);
    expect((await page.request.get(first)).status()).toBe(200);

    // Take it down stops the link working
    await option(modal, 'Only you').click();
    await modal.getByRole('button', { name: 'Take it down' }).click();
    await expect(modal.getByRole('status').filter({
      hasText: 'Link taken down. If you share it again, the same link will work again.',
    })).toBeVisible({ timeout: 30_000 });
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');
    await expect(modal.getByLabel('Link to share')).toHaveCount(0);
    expect((await page.request.get(first)).status()).not.toBe(200);

    // Sharing again brings the same link back, and it works again
    await option(modal, 'Anyone with the link').click();
    await expect(modal.getByLabel('Link to share')).toBeVisible({ timeout: 30_000 });
    expect(await directLink(modal)).toBe(first);
    expect((await page.request.get(first)).status()).toBe(200);
  });

  test('a share that fails puts the choice back and says so in plain words', async ({ page }) => {
    // The storage server refuses to write the public copy
    await page.route(/\/public-credentials\/[^/?]+$/, (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"Internal Server Error"}' })
        : route.continue(),
    );
    const modal = await openShareDialog(page, title);
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');

    await option(modal, 'Anyone with the link').click();
    await expect(modal.getByRole('alert')).toHaveText('Could not create the link.', { timeout: 30_000 });
    await expect(modal).not.toContainText(/internal server error/i);
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');
    await expect(modal.getByLabel('Link to share')).toHaveCount(0);
  });

  test('the arrow keys never change who can see it; Enter and Space do', async ({ page }) => {
    const modal = await openShareDialog(page, title);
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');

    await option(modal, 'Only you').focus();
    for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
      await page.keyboard.press(key);
    }
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');
    await expect(modal.getByLabel('Link to share')).toHaveCount(0);

    // Space on Anyone with the link shares it
    await option(modal, 'Anyone with the link').focus();
    await page.keyboard.press('Space');
    await expect(option(modal, 'Anyone with the link')).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await expect(modal.getByLabel('Link to share')).toBeVisible();

    // Enter on Only you opens the question and moves focus into it;
    // answering returns focus to the option
    await option(modal, 'Only you').focus();
    await page.keyboard.press('Enter');
    await expect(modal.getByRole('button', { name: 'Keep the link' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(option(modal, 'Only you')).toBeFocused();
    await expect(option(modal, 'Anyone with the link')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the QR code asks first, shows the readable link, and the link stays on after closing', async ({ page }) => {
    const modal = await openShareDialog(page, title);
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');

    // While private it asks; Cancel changes nothing
    await modal.getByRole('button', { name: 'QR code' }).click();
    await expect(modal).toContainText('To show a QR code, switch to Anyone with the link?');
    await expect(modal.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');
    await expect(modal.getByRole('img', { name: /QR code/ })).toHaveCount(0);

    // Switch and continue shares it and shows the code in the same click
    await modal.getByRole('button', { name: 'QR code' }).click();
    await modal.getByRole('button', { name: 'Switch and continue' }).click();
    const qrImage = modal.getByRole('img', { name: 'QR code for the link' });
    await expect(qrImage).toBeVisible({ timeout: 30_000 });
    expect(await qrImage.getAttribute('src')).toMatch(/^data:image\//);
    const link = await directLink(modal);

    // Hide QR hides it; closing the dialog leaves the link working
    await modal.getByRole('button', { name: 'Hide QR' }).click();
    await expect(qrImage).toHaveCount(0);
    await modal.getByRole('button', { name: 'Close' }).click();
    await expect(modal).toBeHidden();
    expect((await page.request.get(link)).status()).toBe(200);
  });

  test('Other apps asks first, then sends the readable link', async ({ page }) => {
    // A stand-in share sheet that records what it was given. Set on the open
    // page: the sign-in has already happened in beforeEach.
    await page.evaluate(() => {
      const shared: ShareData[] = [];
      (window as unknown as { shared: ShareData[] }).shared = shared;
      navigator.share = async (data?: ShareData) => {
        shared.push(data ?? {});
      };
    });
    const modal = await openShareDialog(page, title);
    await expect(option(modal, 'Only you')).toHaveAttribute('aria-pressed', 'true');

    await modal.getByRole('button', { name: 'Other apps' }).click();
    await expect(modal).toContainText('To send it with another app, switch to Anyone with the link?');
    await modal.getByRole('button', { name: 'Switch and continue' }).click();
    await expect(modal.getByLabel('Link to share')).toBeVisible({ timeout: 30_000 });
    const readable = await modal.getByLabel('Link to share').inputValue();
    await expect.poll(() => page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared))
      .toEqual([{ title: expect.any(String), url: readable }]);
  });
});

test.describe('refusals', () => {
  test('sign-in refuses a wrong password', async ({ page }) => {
    await page.goto(`${DEPLOYED_URL}/#/login`);
    await page.getByLabel('Email').fill(ACCOUNT_EMAIL);
    await page.getByLabel('Password').fill('not the password at all');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Invalid email or password.', { timeout: 30_000 });
  });

  test('registration refuses passwords that do not match', async ({ page }) => {
    await page.goto(`${DEPLOYED_URL}/#/register`);
    await page.getByLabel('Email').fill('success+lcw-refusal@simulator.amazonses.com');
    await page.getByLabel('Password', { exact: true }).fill('one long password here');
    await page.getByLabel('Confirm password').fill('a different password here');
    await page.getByLabel('Registration code').fill('anything');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toHaveText('Passwords do not match.');
  });

  // The server checks the code at the first thing registration writes (the
  // account Space), so a refused code leaves nothing behind
  test('registration refuses a registration code that is not valid', async ({ page }) => {
    await page.goto(`${DEPLOYED_URL}/#/register`);
    await page.getByLabel('Email').fill(`success+lcw-refusal-${Date.now().toString(36)}@simulator.amazonses.com`);
    await page.getByLabel('Password', { exact: true }).fill('a brand new password, long enough');
    await page.getByLabel('Confirm password').fill('a brand new password, long enough');
    await page.getByLabel('Registration code').fill('not-the-code');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      "That registration code isn't valid or has already been used. Check it against your invitation email. If you've already made an account with it, sign in instead. To get a new code, email support@lcw.app.",
      { timeout: 60_000 },
    );
  });
});
