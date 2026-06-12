import { defineConfig, devices } from '@playwright/test';

// Drives the mobile app's web bundle in a browser (the Ionic UI is a web
// view). Native-shell behaviour (Capacitor plugins) is out of scope here.
export default defineConfig({
  testDir: './src',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  workers: process.env['CI'] ? 2 : undefined,
  reporter: process.env['CI']
    ? [['line'], ['github'], ['html', { open: 'never' }]]
    : [['html'], ['list']],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    // Mobile-shaped viewport; the app is served by the Vite dev server.
    ...devices['Pixel 7'],
    baseURL: 'http://localhost:4301',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // Port 4301 avoids colliding with web-e2e's server on 4200.
    command: 'npx nx serve mobile --port=4301',
    cwd: '../..',
    port: 4301,
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'chromium',
      use: {},
    },
  ],
});
