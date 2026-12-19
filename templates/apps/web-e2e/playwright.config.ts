import { defineConfig, devices } from '@playwright/test';

// Under dist/.playwright/apps/web-e2e: the Nx `e2e` target's output, and the
// folder CI uploads when the job fails.
const REPORT_DIR = '../../dist/.playwright/apps/web-e2e/playwright-report';
const RESULTS_DIR = '../../dist/.playwright/apps/web-e2e/test-results';
// CI's E2E job reads it to prove the run passed a test: no report, or one
// whose every test skipped, fails the job (monkilabs/.github's e2e-gate).
const JSON_REPORT = '../../dist/.playwright/apps/web-e2e/results.json';

export default defineConfig({
  testDir: './src',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  workers: process.env['CI'] ? 2 : undefined,
  // CI: line reporter prints each test as it starts/finishes; github reporter
  // adds annotations on PRs; json is the report the E2E job checks. Local:
  // html + list.
  reporter: process.env['CI']
    ? [
        ['line'],
        ['github'],
        ['html', { open: 'never', outputFolder: REPORT_DIR }],
        ['json', { outputFile: JSON_REPORT }],
      ]
    : [['html', { outputFolder: REPORT_DIR }], ['list']],
  // Traces and failure screenshots. Playwright's defaults (next to this file)
  // are outside the target's output, which left CI's failure upload empty.
  outputDir: RESULTS_DIR,
  // Per-test cap so a single hang can't stall the whole job.
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:4200',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
    // Generous: the local dev server compiles routes on first navigation.
    navigationTimeout: 30_000,
  },
  webServer: {
    // CI runs against the production build (the workflow builds web first);
    // local runs use the dev server.
    command: process.env['CI']
      ? 'npx next start --port=4200'
      : 'npx next dev --port=4200',
    cwd: '../web',
    port: 4200,
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
