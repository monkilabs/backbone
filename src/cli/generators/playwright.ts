import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FRAMEWORK_DEV_PORTS, type CliOptions } from '../types.js';

export async function generatePlaywright(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const e2eDir = join(outDir, 'e2e');

  await mkdir(e2eDir, { recursive: true });

  await writeFile(
    join(outDir, 'playwright.config.ts'),
    `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  workers: process.env['CI'] ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:${FRAMEWORK_DEV_PORTS[options.framework]}',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
`,
    'utf8',
  );

  await writeFile(
    join(e2eDir, 'home.spec.ts'),
    `import { test, expect } from '@playwright/test';

test('home page loads', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/.+/);
  await expect(page.locator('h1')).toBeVisible();
});
`,
    'utf8',
  );
}
