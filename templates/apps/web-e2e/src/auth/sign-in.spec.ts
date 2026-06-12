import { test, expect } from '@playwright/test';

// Golden-path smoke: the sign-in page renders the shared SignInScreen
// (auth pages are thin shells over @{{projectName}}/features).
test('sign-in page renders the auth form', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();
  await expect(page.getByLabel(/email/i)).toBeVisible();
  await expect(page.getByLabel(/^password/i)).toBeVisible();
  await expect(page.getByRole('link', { name: /forgot password/i })).toBeVisible();
});

test('sign-in links to sign-up', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByRole('link', { name: /sign up/i }).click();
  await expect(page).toHaveURL(/\/sign-up/);
});
