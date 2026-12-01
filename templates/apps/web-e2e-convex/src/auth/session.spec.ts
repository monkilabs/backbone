import { test, expect, type Page } from '@playwright/test';

// Sign-in and sign-up against a real Convex backend: the throwaway one
// scripts/e2e-backend.sh starts in CI's E2E job, which exports these. Without
// them (a local `nx e2e` with no such backend) the specs skip.
const backend = process.env['E2E_CONVEX_URL'];
const seededEmail = process.env['E2E_SEEDED_EMAIL'];
const seededPassword = process.env['E2E_SEEDED_PASSWORD'];
const sink = process.env['E2E_EMAIL_SINK_URL'];

test.skip(!backend || !seededEmail || !seededPassword || !sink, 'needs the throwaway backend: bash scripts/e2e-backend.sh');

/**
 * Who the backend says this page's session is. Every Convex call the app makes
 * carries the session token @convex-dev/auth keeps in localStorage; this asks
 * `access:viewer` with it, as those calls would.
 */
async function viewer(page: Page): Promise<{ signedIn: boolean; role: string | null } | null> {
  // The page signs in and then navigates: a call made while it does so loses
  // its page, and answers null for expect.poll to ask again.
  await page.waitForLoadState();
  return page.evaluate(async (url) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('__convexAuthJWT'));
    const token = key ? localStorage.getItem(key) : null;
    const res = await fetch(`${url}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ path: 'access:viewer', args: {}, format: 'json' }),
    });
    return (await res.json()).value;
  }, backend).catch((error: Error) => {
    if (/Execution context was destroyed|navigat/i.test(error.message)) return null;
    throw error;
  });
}

/** The newest code the backend emailed to `email`, read from the catcher. */
async function codeSentTo(email: string): Promise<string> {
  let code = '';
  await expect
    .poll(
      async () => {
        const res = await fetch(`${sink}/messages?to=${encodeURIComponent(email)}`);
        const messages = (await res.json()) as Array<{ html: string }>;
        code = /\b(\d{8})\b/.exec(messages.at(-1)?.html ?? '')?.[1] ?? '';
        return code;
      },
      { message: `no code emailed to ${email}`, timeout: 15_000 },
    )
    .not.toBe('');
  return code;
}

test('a seeded user signs in, and the backend knows who it is', async ({ page }) => {
  await page.goto('/sign-in');
  expect(await viewer(page)).toEqual({ signedIn: false, role: null });
  await page.getByLabel(/email/i).fill(seededEmail!);
  await page.getByLabel(/^password/i).fill(seededPassword!);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect.poll(() => viewer(page)).toEqual({ signedIn: true, role: 'user' });
});

test('a new user signs up with the code the email carries, and is signed in', async ({ page }) => {
  const email = `e2e-sign-up-${Date.now()}@example.com`;
  await page.goto('/sign-up');
  await page.getByLabel(/first name/i).fill('Ada');
  await page.getByLabel(/last name/i).fill('Lovelace');
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/^password/i).fill('correct-horse-battery-9');
  await page.getByLabel(/confirm password/i).fill('correct-horse-battery-9');
  await page.getByRole('button', { name: /sign up/i }).click();

  await page.getByLabel(/verification code/i).fill(await codeSentTo(email));
  await page.getByRole('button', { name: /^verify$/i }).click();
  await expect(page).not.toHaveURL(/\/sign-up/);
  await expect.poll(() => viewer(page)).toEqual({ signedIn: true, role: 'user' });
});
