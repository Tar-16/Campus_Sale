import { type Page, expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Phone photos are usually portrait. Every photo frame is 4:3 and must crop
// them, not grow to fit: one tall card stretches its whole row.

const PORTRAIT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900"><rect width="300" height="900" fill="teal"/></svg>';

/** The height of each loaded listing photo, as a share of its width. */
async function photoShapes(page: Page) {
  const photos = page.locator('main img[src*="/uploads/"]');
  await expect(photos.first()).toBeVisible();
  return photos.evaluateAll((all) =>
    Promise.all(
      (all as HTMLImageElement[]).map(async (img) => {
        img.loading = 'eager';
        await img.decode();
        if (img.naturalHeight !== 900) throw new Error('not the portrait photo');
        return img.offsetHeight / img.offsetWidth;
      }),
    ),
  );
}

test('portrait photos are cropped to the frame', async ({ page }) => {
  await page.route('**/uploads/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: PORTRAIT }),
  );
  await signIn(page, 'ishita@e2e.example.edu');

  await page.goto('/');
  const cards = await photoShapes(page);
  expect(cards.length).toBeGreaterThan(5);
  for (const shape of cards) expect.soft(shape, 'a card on Browse').toBeCloseTo(3 / 4, 1);

  await page.getByRole('link', { name: 'Trekking backpack, 45 litres' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trekking backpack, 45 litres');
  const [cover] = await photoShapes(page);
  expect.soft(cover, 'the listing page').toBeCloseTo(3 / 4, 1);

  await page.goto('/orders?tab=buying');
  await page.locator('main a[href^="/orders/"]').first().click();
  await expect(page.getByRole('heading', { name: 'Payment' })).toBeVisible();
  const [item] = await photoShapes(page);
  expect.soft(item, 'the order page').toBeCloseTo(3 / 4, 1);
});
