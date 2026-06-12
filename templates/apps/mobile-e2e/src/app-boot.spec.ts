import { test, expect } from '@playwright/test';

test('mobile app boots into the Ionic shell', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('ion-app')).toBeVisible();
  await expect(page.locator('ion-content')).toBeVisible();
});
