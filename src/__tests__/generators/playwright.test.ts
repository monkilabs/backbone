import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
const TEMPLATES_ROOT = resolve(dirname(__filename), '../../../templates');
const OUT_DIR = '/test-output';

const E2E_TEMPLATE_FILES = {
  [join(TEMPLATES_ROOT, 'apps/web-e2e/project.json')]: '{"name":"web-e2e","implicitDependencies":["web"]}',
  [join(TEMPLATES_ROOT, 'apps/web-e2e/playwright.config.ts')]: "export default { baseURL: 'http://localhost:4200' };",
  [join(TEMPLATES_ROOT, 'apps/web-e2e/src/home.spec.ts')]: "import { test } from '@playwright/test';",
  [join(TEMPLATES_ROOT, 'apps/web-e2e/src/auth/sign-in.spec.ts')]: "// {{projectName}} golden path",
  [join(TEMPLATES_ROOT, 'apps/web-e2e-convex/src/auth/session.spec.ts')]: '// signs in against Convex',
  [join(TEMPLATES_ROOT, 'apps/mobile-e2e/project.json')]: '{"name":"mobile-e2e","implicitDependencies":["mobile"]}',
  [join(TEMPLATES_ROOT, 'apps/mobile-e2e/playwright.config.ts')]: "export default { baseURL: 'http://localhost:4301' };",
  [join(TEMPLATES_ROOT, 'apps/mobile-e2e/src/app-boot.spec.ts')]: "import { test } from '@playwright/test';",
};

import type { CliOptions } from '../../cli/types.js';
function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return { projectName: 'test-app', monorepo: 'nx', framework: 'nextjs', backend: 'convex', cms: 'none', testing: 'playwright', deployment: 'none', mobile: 'none', packages: { uiLib: true, emailLib: true, llmLib: true }, payments: 'none', observability: 'none', ...overrides };
}

describe('generatePlaywright', () => {
  beforeEach(() => {
    vol.reset();
  });

  describe('nx + nextjs (per-app e2e projects)', () => {
    beforeEach(() => {
      vol.fromJSON(E2E_TEMPLATE_FILES);
    });

    it('scaffolds apps/web-e2e instead of a root config', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions());

      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/project.json'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/playwright.config.ts'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/src/home.spec.ts'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'playwright.config.ts'))).toBe(false);
      expect(vol.existsSync(join(OUT_DIR, 'e2e'))).toBe(false);
    });

    it('interpolates project tokens in copied specs', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions());

      const spec = vol.readFileSync(join(OUT_DIR, 'apps/web-e2e/src/auth/sign-in.spec.ts'), 'utf8') as string;
      expect(spec).toContain('my-project golden path');
    });

    it('adds the specs against a throwaway Convex backend to a Convex scaffold only', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));
      expect(vol.readFileSync(join(OUT_DIR, 'apps/web-e2e/src/auth/session.spec.ts'), 'utf8')).toBe('// signs in against Convex');
      // Beside the shared specs, not instead of them.
      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/src/auth/sign-in.spec.ts'))).toBe(true);

      vol.reset();
      vol.fromJSON(E2E_TEMPLATE_FILES);
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ backend: 'supabase' }));
      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/src/auth/session.spec.ts'))).toBe(false);
    });

    // The sign-in spec opens /sign-in, a page the Next.js generator writes
    // only for a backend with auth (see generateNextjsApp).
    it.each(['prisma', 'drizzle'] as const)('leaves the sign-in spec out with %s, which has no auth provider', async (backend) => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ backend }));

      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/src/auth'))).toBe(false);
      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/src/home.spec.ts'))).toBe(true);
    });

    it.each(['convex', 'supabase'] as const)('keeps the sign-in spec with %s', async (backend) => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ backend }));

      expect(vol.existsSync(join(OUT_DIR, 'apps/web-e2e/src/auth/sign-in.spec.ts'))).toBe(true);
    });

    it('adds apps/mobile-e2e when ionic is selected', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ mobile: 'ionic' }));

      expect(vol.existsSync(join(OUT_DIR, 'apps/mobile-e2e/project.json'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'apps/mobile-e2e/src/app-boot.spec.ts'))).toBe(true);
    });

    it('skips apps/mobile-e2e without a mobile app', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ mobile: 'none' }));

      expect(vol.existsSync(join(OUT_DIR, 'apps/mobile-e2e'))).toBe(false);
    });

    it('throws when the web-e2e template is missing', async () => {
      vol.reset();
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await expect(generatePlaywright('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
        /web-e2e template directory not found/,
      );
    });
  });

  describe('flat layout (turborepo / astro)', () => {
    it('creates a root playwright.config.ts for turborepo', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

      expect(vol.existsSync(join(OUT_DIR, 'playwright.config.ts'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'e2e', 'home.spec.ts'))).toBe(true);
    });

    it('playwright config contains baseURL with localhost:3000 for nextjs', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

      const content = vol.readFileSync(join(OUT_DIR, 'playwright.config.ts'), 'utf8') as string;
      expect(content).toContain('http://localhost:3000');
    });

    it('home spec imports from @playwright/test', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

      const content = vol.readFileSync(join(OUT_DIR, 'e2e', 'home.spec.ts'), 'utf8') as string;
      expect(content).toContain('@playwright/test');
    });

    // A 404 page has a title and an <h1> too: a spec that checks only those
    // passes when the home page is missing.
    it.each([
      ['turborepo + nextjs', { monorepo: 'turborepo' as const }],
      ['astro', { framework: 'astro' as const, backend: 'supabase' as const }],
    ])('home spec (%s) fails on a 404: it checks the status and the project-name heading', async (_name, overrides) => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions(overrides));

      const content = vol.readFileSync(join(OUT_DIR, 'e2e', 'home.spec.ts'), 'utf8') as string;
      expect(content).toContain("expect(response?.status(), 'status of /').toBe(200);");
      expect(content).toContain("getByRole('heading', { level: 1, name: 'my-project' })");
      expect(content).not.toContain("locator('h1')");
    });

    it('uses port 4321 for astro framework (nx falls back to flat layout)', async () => {
      const { generatePlaywright } = await import('../../cli/generators/playwright.js');
      await generatePlaywright('my-project', OUT_DIR, makeOptions({
        framework: 'astro',
        backend: 'supabase',
        packages: { uiLib: false, emailLib: false, llmLib: false },
      }));

      const content = vol.readFileSync(join(OUT_DIR, 'playwright.config.ts'), 'utf8') as string;
      expect(content).toContain('http://localhost:4321');
      expect(content).not.toContain('http://localhost:3000');
    });
  });
});
