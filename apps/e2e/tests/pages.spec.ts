import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Every page at phone width, filled with the demo data: nothing may fail to
// load, stick out sideways, or break a WCAG A/AA rule that axe can check.

test.use({
  viewport: { width: 375, height: 812 },
  // Without it axe can measure a button halfway through its colour transition.
  contextOptions: { reducedMotion: 'reduce' },
});

async function expectGoodPage(page: Page, path: string) {
  await page.goto(path);
  await expectGood(page, path);
}

/** The same checks on whatever page is open. */
async function expectGood(page: Page, path: string) {
  await expect(page.locator('h1')).toBeVisible();
  // Skeletons announce themselves as a status that says "Loading…".
  await expect(page.getByText(/^(Loading|Searching|Opening)/)).toHaveCount(0);
  await expect(page.getByText(/^Could not/)).toHaveCount(0);
  const { content, viewport } = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(content, `${path} is wider than the screen`).toBeLessThanOrEqual(viewport);

  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const problems = violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.html} ${n.failureSummary ?? ''}`),
  );
  expect.soft(problems, `${path} has accessibility problems`).toEqual([]);
}

/** Where the first link on `from` whose address starts with `prefix` leads. */
async function firstLink(page: Page, from: string, prefix: string) {
  await page.goto(from);
  const link = page.locator(`main a[href^="${prefix}"]:not([href$="/new"])`).first();
  return (await link.getAttribute('href'))!;
}

test('public pages', async ({ page }) => {
  for (const path of ['/', '/login', '/no/such/page']) await expectGoodPage(page, path);
});

test('a student’s pages', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, 'aarav@e2e.example.edu');
  for (const path of [
    '/',
    '/listings/new',
    '/my-listings',
    '/orders?tab=buying',
    '/orders?tab=selling',
    '/earnings',
    '/messages',
    '/wishlist',
    await firstLink(page, '/', '/listings/'),
    await firstLink(page, '/orders?tab=buying', '/orders/'),
    await firstLink(page, '/orders?tab=selling', '/orders/'),
    await firstLink(page, '/messages', '/messages/'),
    await firstLink(page, await firstLink(page, '/', '/listings/'), '/users/'),
  ]) {
    await expectGoodPage(page, path);
  }

  await page.goto('/my-listings');
  await page.getByRole('link', { name: 'Edit' }).first().click();
  await expect(page.getByRole('heading', { name: 'Edit listing' })).toBeVisible();
  await expectGood(page, 'the edit form');

  // Only a payment attempt has a checkout page; the demo has one order to pay.
  await page.goto('/orders?tab=buying');
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Mock checkout')).toBeVisible();
  await expectGood(page, 'the checkout');
});

test('the admin’s pages', async ({ page }) => {
  await signIn(page, 'admin@e2e.example.edu');
  for (const path of ['/admin/disputes', '/admin/moderation']) await expectGoodPage(page, path);
});
