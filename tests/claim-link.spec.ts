import { test, expect } from '@playwright/test';
import { claimLinkFrom } from '../src/lib/claimLink';

// A claim link (src/lib/claimLink.ts) and the first steps of the page it
// opens (src/pages/RequestPage.tsx), which need no account. Collecting and
// saving through a link run against the deployed wallet
// (tests/deployed.spec.ts).

const params = (entries: Record<string, string>) => new URLSearchParams(entries);

test("reads the exchange address and the page the link says it is from, in the wallet app's parameters", () => {
  expect(
    claimLinkFrom(params({ issuer: 'https://issuer.example', vc_request_url: 'https://api.issuer.example/workflows/badge/exchanges/abc?ctx=1', challenge: 'c', auth_type: 'bearer' })),
  ).toEqual({ exchangeUrl: 'https://api.issuer.example/workflows/badge/exchanges/abc?ctx=1', exchangeHost: 'api.issuer.example', issuerHost: 'issuer.example' });
  // The exchange address is all the wallet needs
  expect(claimLinkFrom(params({ vc_request_url: 'https://api.issuer.example/x' }))).toEqual({ exchangeUrl: 'https://api.issuer.example/x', exchangeHost: 'api.issuer.example' });
  // An issuer that is no address is left out, not shown
  expect(claimLinkFrom(params({ issuer: 'Trusted University', vc_request_url: 'https://api.issuer.example/x' }))?.issuerHost).toBeUndefined();
  expect(claimLinkFrom(params({ issuer: 'javascript:alert(1)', vc_request_url: 'https://api.issuer.example/x' }))?.issuerHost).toBeUndefined();
});

test('is no claim link without an HTTPS exchange address', () => {
  expect(claimLinkFrom(params({}))).toBeNull();
  expect(claimLinkFrom(params({ issuer: 'https://issuer.example', challenge: 'c' }))).toBeNull();
  expect(claimLinkFrom(params({ vc_request_url: 'not an address' }))).toBeNull();
  expect(claimLinkFrom(params({ vc_request_url: 'javascript:alert(1)' }))).toBeNull();
  expect(claimLinkFrom(params({ vc_request_url: 'http://api.issuer.example/x' }))).toBeNull();
  // A local stack is plain HTTP
  expect(claimLinkFrom(params({ vc_request_url: 'http://localhost:3013/x' }))?.exchangeHost).toBe('localhost:3013');
  expect(claimLinkFrom(params({ vc_request_url: 'http://127.0.0.1:3013/x' }))?.exchangeHost).toBe('127.0.0.1:3013');
});

const LINK =
  '/#/request?issuer=' + encodeURIComponent('https://issuer.example') + '&vc_request_url=' + encodeURIComponent('https://api.issuer.example/exchanges/1') + '&challenge=c&auth_type=bearer';

test('the page asks before the wallet contacts anything, naming both addresses', async ({ page }) => {
  const contacted: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('issuer.example')) {
      contacted.push(request.url());
    }
  });
  await page.goto(LINK);
  await expect(page.getByRole('heading', { name: 'Add a credential to your wallet?' })).toBeVisible();
  await expect(page.getByText('issuer.example sent you here to collect a credential.')).toBeVisible();
  await expect(page.getByTestId('exchange-host')).toHaveText('api.issuer.example');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();

  // Continue, in a window with no session: confirm who is there first.
  // Still nothing has gone to the issuer.
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText("To keep your wallet safe, confirm it's you before this credential is saved.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with password' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  expect(contacted).toEqual([]);
});

test('a link with no usable exchange address says so', async ({ page }) => {
  await page.goto('/#/request?issuer=' + encodeURIComponent('https://issuer.example') + '&vc_request_url=' + encodeURIComponent('http://api.issuer.example/exchanges/1'));
  await expect(page.getByRole('alert')).toContainText("This link can't be used to add a credential");
  await expect(page.getByRole('heading', { name: 'Add a credential to your wallet?' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open my wallet' })).toBeVisible();
});

test('a link with no issuer named still says where the wallet would collect from', async ({ page }) => {
  await page.goto('/#/request?vc_request_url=' + encodeURIComponent('https://api.issuer.example/exchanges/1'));
  await expect(page.getByText('This link is for collecting a credential.')).toBeVisible();
  await expect(page.getByTestId('exchange-host')).toHaveText('api.issuer.example');
});
