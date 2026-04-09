import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join } from 'node:path';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const OUT_DIR = '/test-output';

import type { CliOptions } from '../../cli/types.js';
function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return { projectName: 'test-app', monorepo: 'nx', framework: 'nextjs', backend: 'convex', cms: 'none', testing: 'playwright', deployment: 'none', mobile: 'none', packages: { uiLib: true, emailLib: true, llmLib: true }, payments: 'none', observability: 'none', ...overrides };
}

describe('generatePlaywright', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    const { generatePlaywright } = await import('../../cli/generators/playwright.js');
    await expect(generatePlaywright('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates playwright.config.ts', async () => {
    const { generatePlaywright } = await import('../../cli/generators/playwright.js');
    await generatePlaywright('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'playwright.config.ts'))).toBe(true);
  });

  it('playwright config contains baseURL with localhost:3000 for nextjs', async () => {
    const { generatePlaywright } = await import('../../cli/generators/playwright.js');
    await generatePlaywright('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(join(OUT_DIR, 'playwright.config.ts'), 'utf8') as string;
    expect(content).toContain('http://localhost:3000');
  });

  it('creates e2e/home.spec.ts', async () => {
    const { generatePlaywright } = await import('../../cli/generators/playwright.js');
    await generatePlaywright('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'e2e', 'home.spec.ts'))).toBe(true);
  });

  it('home spec imports from @playwright/test', async () => {
    const { generatePlaywright } = await import('../../cli/generators/playwright.js');
    await generatePlaywright('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(join(OUT_DIR, 'e2e', 'home.spec.ts'), 'utf8') as string;
    expect(content).toContain('@playwright/test');
  });

  it('uses port 4321 for astro framework', async () => {
    const { generatePlaywright } = await import('../../cli/generators/playwright.js');
    await generatePlaywright('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));

    const content = vol.readFileSync(join(OUT_DIR, 'playwright.config.ts'), 'utf8') as string;
    expect(content).toContain('http://localhost:4321');
    expect(content).not.toContain('http://localhost:3000');
  });
});
