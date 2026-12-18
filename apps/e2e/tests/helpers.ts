import { type APIRequestContext, type Page, expect } from '@playwright/test';

const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8026';

/** The newest login code Mailpit has received for `email`, sent after `since`. */
async function readOtp(request: APIRequestContext, email: string, since: number): Promise<string> {
  let code: string | undefined;
  await expect(async () => {
    const search = await request.get(`${MAILPIT}/api/v1/search`, {
      params: { query: `to:"${email}"`, limit: 1 },
    });
    const { messages } = (await search.json()) as { messages: { ID: string; Created: string }[] };
    const newest = messages[0];
    expect(newest && Date.parse(newest.Created) >= since).toBe(true);
    const message = await request.get(`${MAILPIT}/api/v1/message/${newest!.ID}`);
    const { Text } = (await message.json()) as { Text: string };
    code = /\b(\d{6})\b/.exec(Text)?.[1];
    expect(code).toBeTruthy();
  }).toPass({ timeout: 15_000 });
  return code!;
}

/** Signs in through the login page, with the code from the email. `name` is for a new account. */
export async function signIn(page: Page, email: string, name?: string) {
  await page.goto('/login');
  await page.getByLabel('College email').fill(email);
  const since = Date.now() - 2_000;
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('6-digit code').fill(await readOtp(page.request, email, since));
  await page.getByRole('button', { name: 'Sign in' }).click();
  if (name) {
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(
    page.getByRole('heading', { level: 1, name: "Stuff your seniors don't need anymore" }),
  ).toBeVisible();
}
