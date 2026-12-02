import { test, expect, type Page } from '@playwright/test';

// Safari on iPhone and iPad zooms the page in when someone taps into a text
// box whose text is smaller than 16px, and doesn't zoom back out (#283). So on
// a phone, and on any device used mainly by touch, every text box has 16px
// text; on a computer they keep their own size.
// Needs only the dev server, which the Playwright config starts:
//
//   npx playwright test tests/phone-text-size.spec.ts
//
// Chromium doesn't zoom like Safari does, so these tests check the cause (the
// text size), not the zoom itself; a real iPhone shows the zoom is gone.

const PHONE = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
const COMPUTER = { viewport: { width: 1280, height: 800 } };

const TEXT_BOXES = 'input:not([type=checkbox], [type=radio], [type=file], [type=hidden]), textarea, select';

// The signed-out pages and their text boxes, by id: these show without an
// account, so the test runs them for real. The forgot page has two steps.
const PAGES: { path: string; boxes: string[]; step?: string }[] = [
  { path: '/#/login', boxes: ['email', 'password'] },
  { path: '/#/register', boxes: ['email', 'password', 'confirmPassword', 'registrationCode'] },
  { path: '/#/forgot', boxes: ['email'] },
  { path: '/#/forgot', boxes: ['email', 'code', 'new-password', 'confirm-password'], step: 'I already have a code' },
];

// Every visible text box on the page, with its computed text size
async function textBoxSizes(page: Page): Promise<Record<string, string>> {
  return page.locator(TEXT_BOXES).evaluateAll((boxes) =>
    Object.fromEntries(
      boxes
        .filter((box) => (box as HTMLElement).offsetParent !== null)
        .map((box) => [box.id || box.outerHTML, getComputedStyle(box).fontSize])
    )
  );
}

// A text box, a multi-line box and a list, each with a smaller Tailwind size
// than 16px, as a part of the wallet not on these pages would have them
async function addSmallBoxes(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.innerHTML =
      '<input id="probe-xs" class="text-xs" readonly value="link">' +
      '<textarea id="probe-textarea" class="text-sm"></textarea>' +
      '<select id="probe-select" class="text-sm"><option>One</option></select>';
    document.body.append(probe);
    return Object.fromEntries(
      [...probe.children].map((box) => [box.id, getComputedStyle(box).fontSize])
    );
  });
}

// The JSON editor from Add Credential, which sets its own sizes. In its text
// view: the editing area (not a text box) and, once Search is open, the Search
// and Replace boxes. In its tree view: the box that opens on a value, and the
// Search box.
type EditorSizes = { area: string; search: string[]; treeValue: string; treeSearch: string };
async function jsonEditorSizes(page: Page): Promise<EditorSizes> {
  const size = (el: Element) => getComputedStyle(el).fontSize;
  await page.evaluate(async () => (await import('/tests/harness/jsonInput.tsx')).show());
  const harness = page.locator('#json-input-harness');
  const area = harness.locator('[contenteditable=true]');
  await expect(area).toBeVisible();
  await harness.getByRole('button', { name: 'Search (Ctrl+F)' }).click();
  const boxes = harness.locator('.cm-search input:not([type=checkbox])');
  await expect(boxes).toHaveCount(2);
  const text = { area: await area.evaluate(size), search: await boxes.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize)) };

  await harness.locator('button[title^="Switch to tree mode"]').click();
  await harness.locator('.jse-value').first().dblclick();
  const value = harness.locator('.jse-value[contenteditable=true]');
  await expect(value).toBeVisible();
  const treeValue = await value.evaluate(size);
  await page.keyboard.press('Escape');
  await harness.getByRole('button', { name: 'Search (Ctrl+F)' }).click();
  const search = harness.locator('input.jse-search-input');
  await expect(search).toBeVisible();
  return { ...text, treeValue, treeSearch: await search.evaluate(size) };
}

async function openPage(page: Page, { path, step }: (typeof PAGES)[number]) {
  await page.goto(path);
  if (step) await page.getByRole('button', { name: step }).click();
  await expect(page.locator(TEXT_BOXES).first()).toBeVisible();
}

test.describe('on a phone', () => {
  test.use(PHONE);

  test('every text box on the signed-out pages has 16px text', async ({ page }) => {
    for (const p of PAGES) {
      await openPage(page, p);
      const sizes = await textBoxSizes(page);
      expect(Object.keys(sizes).sort(), p.path).toEqual([...p.boxes].sort());
      for (const [box, size] of Object.entries(sizes)) expect(size, `${p.path} ${box}`).toBe('16px');
      // Only text boxes change: the label above the first box keeps its size
      await expect(page.locator(`label[for="${p.boxes[0]}"]`)).toHaveCSS('font-size', '14px');
    }
  });

  test('text boxes with a smaller size of their own have 16px text', async ({ page }) => {
    await page.goto('/#/login');
    expect(await addSmallBoxes(page)).toEqual({ 'probe-xs': '16px', 'probe-textarea': '16px', 'probe-select': '16px' });
  });

  test('the JSON editor has 16px text, in its text boxes too', async ({ page }) => {
    await page.goto('/#/login');
    expect(await jsonEditorSizes(page)).toEqual({ area: '16px', search: ['16px', '16px'], treeValue: '16px', treeSearch: '16px' });
  });
});

test.describe('on a computer', () => {
  test.use(COMPUTER);

  test('text boxes on the signed-out pages keep their 14px text', async ({ page }) => {
    for (const p of PAGES) {
      await openPage(page, p);
      const sizes = await textBoxSizes(page);
      expect(Object.keys(sizes).sort(), p.path).toEqual([...p.boxes].sort());
      for (const [box, size] of Object.entries(sizes)) expect(size, `${p.path} ${box}`).toBe('14px');
    }
  });

  test('text boxes keep a smaller size of their own', async ({ page }) => {
    await page.goto('/#/login');
    expect(await addSmallBoxes(page)).toEqual({ 'probe-xs': '12px', 'probe-textarea': '14px', 'probe-select': '14px' });
  });

  test('the JSON editor keeps its own sizes', async ({ page }) => {
    await page.goto('/#/login');
    expect(await jsonEditorSizes(page)).toEqual({ area: '14px', search: ['12.8px', '12.8px'], treeValue: '14px', treeSearch: '16px' });
  });
});

// Tailwind's md breakpoint, where the layout stops being the phone layout:
// with a mouse or trackpad, text boxes take their own size from there up
test('text boxes switch to their own size at 768px wide', async ({ page }) => {
  await page.setViewportSize({ width: 767, height: 800 });
  await page.goto('/#/login');
  await expect(page.locator('#email')).toHaveCSS('font-size', '16px');
  await page.setViewportSize({ width: 768, height: 800 });
  await expect(page.locator('#email')).toHaveCSS('font-size', '14px');
});

// A phone turned sideways (an iPhone 13, 844px wide) or an iPad is wider than
// md, but Safari zooms there too, so touch devices keep 16px text
test.describe('on a touch device wider than 768px', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test('text boxes and the JSON editor have 16px text', async ({ page }) => {
    await page.goto('/#/login');
    await expect(page.locator('#email')).toHaveCSS('font-size', '16px');
    expect(await addSmallBoxes(page)).toEqual({ 'probe-xs': '16px', 'probe-textarea': '16px', 'probe-select': '16px' });
    expect(await jsonEditorSizes(page)).toEqual({ area: '16px', search: ['16px', '16px'], treeValue: '16px', treeSearch: '16px' });
  });
});
