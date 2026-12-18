import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Every page at phone width, filled with the demo data: nothing may fail to
// load, stick out sideways, or break a WCAG A/AA rule that axe can check.

test.use({ viewport: { width: 375, height: 812 } });

async function expectGoodPage(page: Page, path: string) {
  await page.goto(path);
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
  const link = page.locator(`main a[href^="${prefix}"]`).first();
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
  ]) {
    await expectGoodPage(page, path);
  }
});

test('the admin’s pages', async ({ page }) => {
  await signIn(page, 'admin@e2e.example.edu');
  for (const path of ['/admin/disputes', '/admin/moderation']) await expectGoodPage(page, path);
});
