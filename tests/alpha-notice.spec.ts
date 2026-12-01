import { test, expect } from '@playwright/test';

// The alpha notice (#194) on the pages a signed-out visitor sees, and the
// wallet's name in its manifest. Needs only the dev server, which the
// Playwright config starts:
//
//   npx playwright test tests/alpha-notice.spec.ts
//
// The line under the wallet's name inside the wallet needs a signed-in
// account, so tests/deployed.spec.ts checks that one.

// The alpha notice (#194): agreed wording, so each page is checked whole
test('shows the alpha notice on the login and registration pages', async ({ page, request }) => {
  const notices = {
    '/#/login':
      "Alpha: an early test version, for testing only. Thanks for helping us test it. Use the test badge, not your real credentials. We don't plan to change or reset the alpha while it runs, but we may take it offline if something goes seriously wrong. When the alpha ends, we delete every account and everything in it. To keep a copy, use Settings → Download my data.",
    '/#/register':
      "Alpha: an early test version. Use the test badge, not your real credentials. We don't plan to change or reset the alpha while it runs, but we may take it offline if something goes seriously wrong. When the alpha ends, we delete every account and everything in it.",
  };
  for (const [path, notice] of Object.entries(notices)) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Learner Credential Wallet' })).toBeVisible();
    await expect(page.getByRole('note')).toHaveText(notice);
    await expect(page.locator('body')).not.toContainText(/sandbox|reset frequently/i);
  }
  // Still on the registration page: what the recovery code is, under the passwords
  await expect(
    page.getByText('If you forget your password, we can email you a recovery code. We keep one for your account, encrypted, until the alpha ends.'),
  ).toBeVisible();

  // The name the browser's wallet chooser shows, and the installed app's
  const manifest = await (await request.get('/manifest.json')).json();
  expect(manifest.name).toBe('Learner Credential Wallet Alpha');
  expect(manifest.short_name).toBe('LCW Alpha');
});
