import { test, expect } from '@playwright/test';

// Next's own 404 page has a title and an <h1> ("404") too, so the status and
// the home page's own heading are what tell the two apart.
test('home page loads', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status(), 'status of /').toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '{{projectName}}', exact: true })).toBeVisible();
  await expect(page.getByText('This page could not be found')).toHaveCount(0);
});
