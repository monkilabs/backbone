import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTH_BACKENDS, FRAMEWORK_DEV_PORTS, type CliOptions } from '../types.js';

const TEMPLATES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
);

function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

async function copyInterpolated(
  src: string,
  dest: string,
  projectName: string,
): Promise<void> {
  await mkdir(dest, { recursive: true });

  const entries = await readdir(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);

    if (entry.isDirectory()) {
      await copyInterpolated(srcPath, destPath, projectName);
    } else {
      const buf = await readFile(srcPath);
      if (buf.includes(0)) {
        await writeFile(destPath, buf);
      } else {
        await writeFile(destPath, interpolate(buf.toString('utf8'), projectName), 'utf8');
      }
    }
  }
}

/**
 * Nx + Next.js workspaces get per-app Playwright projects (`apps/web-e2e`,
 * plus `apps/mobile-e2e` when Ionic is selected) wired as `e2e` targets with
 * `implicitDependencies`, so `nx affected --target=e2e` re-runs them when an
 * app or a shared package changes. Other combinations keep the flat layout:
 * a root `playwright.config.ts` + `e2e/` directory.
 */
export async function generatePlaywright(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  if (options.monorepo === 'nx' && options.framework === 'nextjs') {
    const webE2eTemplate = join(TEMPLATES_ROOT, 'apps', 'web-e2e');
    const s = await stat(webE2eTemplate).catch(() => null);
    if (!s?.isDirectory()) {
      throw new Error(`[Playwright] web-e2e template directory not found: ${webE2eTemplate}`);
    }
    await copyInterpolated(webE2eTemplate, join(outDir, 'apps', 'web-e2e'), projectName);
    // Specs against a real Convex backend: the throwaway one
    // scripts/e2e-backend.sh starts. They name Convex functions, so only a
    // Convex scaffold gets them.
    if (options.backend === 'convex') {
      await copyInterpolated(join(TEMPLATES_ROOT, 'apps', 'web-e2e-convex'), join(outDir, 'apps', 'web-e2e'), projectName);
    }
    // The sign-in spec opens /sign-in, a page only a backend with auth gets
    // (see generateNextjsApp).
    if (!AUTH_BACKENDS.has(options.backend)) {
      await rm(join(outDir, 'apps', 'web-e2e', 'src', 'auth'), { recursive: true, force: true });
    }

    if (options.mobile === 'ionic') {
      await copyInterpolated(
        join(TEMPLATES_ROOT, 'apps', 'mobile-e2e'),
        join(outDir, 'apps', 'mobile-e2e'),
        projectName,
      );
    }
    return;
  }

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

  // The project name is in the home page's <h1> on every framework (Astro's
  // reads "Welcome to <name>"), and never in a 404 page's.
  await writeFile(
    join(e2eDir, 'home.spec.ts'),
    `import { test, expect } from '@playwright/test';

// A 404 page has a title and an <h1> too, so the status and the home page's
// own heading are what tell the two apart.
test('home page loads', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status(), 'status of /').toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '${projectName}' })).toBeVisible();
  await expect(page.getByText('This page could not be found')).toHaveCount(0);
});
`,
    'utf8',
  );
}
