import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

const PRICE = '₹1,250';

test('an escrow sale, from listing to the seller’s earnings', async ({ browser }) => {
  test.setTimeout(90_000);
  // New accounts and a new title per run, so a retry never meets its own leftovers.
  const run = Date.now();
  const title = `Desk lamp ${run}`;

  // Two people, two browsers: each context has its own cookies.
  const buyer = await (await browser.newContext()).newPage();
  const seller = await (await browser.newContext()).newPage();

  await test.step('both sign in with a code from their email', async () => {
    await signIn(buyer, `buyer-${run}@e2e.example.edu`, 'Bela Buyer');
    await signIn(seller, `seller-${run}@e2e.example.edu`, 'Sam Seller');
  });

  await test.step('the seller publishes a listing', async () => {
    await seller.getByRole('link', { name: 'Sell something' }).click();
    await seller.getByLabel('Title').fill(title);
    await seller.getByLabel('Description').fill('Warm light, flexible neck, works perfectly.');
    await seller.getByLabel(/^Price/).fill('1250');
    await seller.getByLabel('Where can you meet?').fill('Library entrance');
    await seller.getByRole('button', { name: 'Publish listing' }).click();
    await expect(seller.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });

  await test.step('the buyer finds it and buys it with escrow', async () => {
    await buyer.getByRole('searchbox').fill(title);
    await buyer.getByRole('searchbox').press('Enter');
    await buyer.getByRole('link', { name: new RegExp(title) }).click();
    await buyer.getByRole('button', { name: `Buy for ${PRICE}` }).click();
    await expect(buyer.getByRole('radio', { name: /Pay online \(escrow\)/ })).toBeChecked();
    await buyer.getByRole('button', { name: 'Place order' }).click();
    await expect(buyer.getByRole('heading', { level: 1, name: 'My orders' })).toBeVisible();
  });

  await test.step('the buyer pays on the mock checkout', async () => {
    await buyer.getByRole('button', { name: `Pay ${PRICE}` }).click();
    await expect(buyer).toHaveURL(/\/checkout\/mock\//);
    await buyer.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(buyer.getByRole('heading', { name: 'Payment received' })).toBeVisible();
  });

  await test.step('the money is held, not yet earned', async () => {
    await seller.goto('/earnings');
    await expect(seller.getByText('Held in escrow').locator('..')).toContainText(PRICE);
    await expect(seller.getByText('Released to you').locator('..')).toContainText('₹0');
  });

  let code = '';
  await test.step('the buyer shows their handover code', async () => {
    await buyer.getByRole('link', { name: 'Go to the order' }).click();
    await buyer.getByRole('button', { name: 'Show handover code' }).click();
    const shown = buyer.getByLabel(/^Handover code/);
    await expect(shown).toHaveText(/^\d{6}$/);
    code = await shown.innerText();
  });

  await test.step('the seller enters the code and the order completes', async () => {
    await seller.goto('/orders?tab=selling');
    await seller.getByRole('link', { name: 'Enter handover code' }).click();

    // A wrong code is refused and costs an attempt.
    const wrong = code === '000000' ? '111111' : '000000';
    await seller.getByLabel('Handover code').fill(wrong);
    await seller.getByRole('button', { name: 'Confirm handover' }).click();
    await expect(seller.getByRole('alert')).toContainText('4');

    await seller.getByLabel('Handover code').fill(code);
    await seller.getByRole('button', { name: 'Confirm handover' }).click();
    await expect(seller.getByText('Completed', { exact: true })).toBeVisible();
  });

  await test.step('the buyer sees it completed too', async () => {
    await buyer.reload();
    await expect(buyer.getByText('Completed', { exact: true })).toBeVisible();
  });

  await test.step('the seller’s earnings show the amount', async () => {
    await seller.goto('/earnings');
    await expect(seller.getByText('Released to you').locator('..')).toContainText(PRICE);
    await expect(seller.getByText('Held in escrow').locator('..')).toContainText('₹0');
    await expect(seller.getByRole('listitem').filter({ hasText: title })).toContainText(
      `+${PRICE}`,
    );
  });
});
