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
// The convex generator computes TEMPLATE_DIR relative to its own file:
// src/cli/generators/convex.ts → templates/backend/convex
const TEMPLATE_DIR = resolve(dirname(__filename), '../../../templates/backend/convex');
const OUT_DIR = '/test-output';

/** Fake Convex template files — the real ones don't exist on disk. */
const TEMPLATE_FILES = {
  [join(TEMPLATE_DIR, 'schema.ts.tpl')]:
    "import { defineSchema } from 'convex/server';\nexport default defineSchema({ /* {{projectName}} */ });",
  [join(TEMPLATE_DIR, '_generated', 'api.d.ts.tpl')]: '// generated for {{projectName}}',
  [resolve(TEMPLATE_DIR, '../convex-scripts/db-setup.mjs')]: '// db:setup for {{projectName}}',
  [resolve(TEMPLATE_DIR, '../convex-scripts/e2e-backend.sh')]: '# e2e backend',
  [resolve(TEMPLATE_DIR, '../convex-scripts/e2e-email-sink.mjs')]: '// e2e email sink',
};

/** Pre-existing root package.json that convex generator reads and mutates. */
const INITIAL_ROOT_PKG = JSON.stringify({ name: 'test-web', dependencies: {} }, null, 2);

const DEFAULT_OPTIONS = {
  projectName: 'my-project',
  framework: 'nextjs' as const,
  backend: 'convex' as const,
  cms: 'none' as const,
  testing: 'playwright' as const,
  deployment: 'none' as const,
  monorepo: 'turborepo' as const,
  mobile: 'none' as const,
  packages: { uiLib: false, emailLib: false, llmLib: false },
  payments: 'none' as const,
  observability: 'none' as const,
};

describe('generateConvex', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await expect(generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS)).resolves.toBeUndefined();
  });

  it('creates convex/ directory with template files', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    // .tpl suffix should be stripped
    expect(vol.existsSync(join(OUT_DIR, 'convex', 'schema.ts'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'convex', '_generated', 'api.d.ts'))).toBe(true);
  });

  it('creates apps/web/src/lib/backend.ts with Convex shim', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const backendPath = join(OUT_DIR, 'apps', 'web', 'src', 'lib', 'backend.ts');
    expect(vol.existsSync(backendPath)).toBe(true);

    const content = vol.readFileSync(backendPath, 'utf8') as string;
    expect(content).toContain("from 'convex/react'");
    expect(content).toContain('useQuery');
    expect(content).toContain('useMutation');
  });

  // A page rendered at build time has no nonce on its scripts, so the
  // proxy's Content-Security-Policy would block them.
  it('writes a root layout that renders every page per request', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const layout = vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'src', 'app', 'layout.tsx'), 'utf8') as string;
    expect(layout).toContain("import { connection } from 'next/server';");
    expect(layout).toMatch(/export default async function RootLayout\([^)]*\) \{\n(?:\s*\/\/.*\n)*\s*await connection\(\);/);
  });

  it('adds convex to root package.json dependencies', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const pkg = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string,
    );
    expect(pkg.dependencies?.convex).toBe('^1.51.2');
  });

  it('does NOT write supabase config files', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const files = vol.toJSON();
    const outKeys = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
    expect(outKeys.some((p) => p.includes('supabase'))).toBe(false);
  });

  it('interpolates {{projectName}} in convex template files', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const schema = vol.readFileSync(join(OUT_DIR, 'convex', 'schema.ts'), 'utf8') as string;
    expect(schema).toContain('my-project');
    expect(schema).not.toContain('{{projectName}}');
  });

  it('does not create use-upgrade.ts (Stripe hook removed)', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const hookPath = join(OUT_DIR, 'apps', 'web', 'src', 'lib', 'use-upgrade.ts');
    expect(vol.existsSync(hookPath)).toBe(false);
  });

  it('adds pinned convex dependencies to root package.json', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const pkg = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string,
    );
    expect(pkg.dependencies?.convex).toBe('^1.51.2');
    // A caret on 0.0.x pins one release: convex/auth.ts wraps the library's
    // internals, so a newer one must be checked before projects get it.
    expect(pkg.dependencies?.['@convex-dev/auth']).toBe('^0.0.100');
    // 0.0.100's peer range.
    expect(pkg.dependencies?.['@auth/core']).toBe('^0.41.2');
    // The codes come from convex/random.ts: the deprecated oslo is gone.
    expect(pkg.dependencies).not.toHaveProperty('oslo');
  });

  it('adds `npm run db:setup`, as a root script that Convex never bundles', async () => {
    vol.fromJSON({ ...TEMPLATE_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.scripts?.['db:setup']).toBe('node scripts/db-setup.mjs');
    // Copied as is: it is a script, with nothing to interpolate.
    expect(vol.readFileSync(join(OUT_DIR, 'scripts', 'db-setup.mjs'), 'utf8')).toBe('// db:setup for {{projectName}}');
    expect(vol.existsSync(join(OUT_DIR, 'convex', 'db-setup.mjs'))).toBe(false);
  });

  it("adds the throwaway E2E backend's script and email catcher beside it", async () => {
    vol.fromJSON({ ...TEMPLATE_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

    expect(vol.readFileSync(join(OUT_DIR, 'scripts', 'e2e-backend.sh'), 'utf8')).toBe('# e2e backend');
    expect(vol.readFileSync(join(OUT_DIR, 'scripts', 'e2e-email-sink.mjs'), 'utf8')).toBe('// e2e email sink');
  });

  it('throws when template directory does not exist', async () => {
    // Only web package.json — no template dir in vol
    vol.fromJSON({ [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
    const { generateConvex } = await import('../../cli/generators/convex.js');
    await expect(generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS)).rejects.toThrow(
      '[Convex] backend template directory not found',
    );
  });

  describe('the Convex test harness', () => {
    const NX_TEST_DIR = resolve(TEMPLATE_DIR, '../convex-nx');
    const HARNESS_FILES = {
      [join(NX_TEST_DIR, 'jest.config.ts')]: "export default { displayName: 'convex' };",
      [join(NX_TEST_DIR, '__tests__', 'fakeConvex.ts')]: '// fake backend for {{projectName}}',
    };

    it('lays the Jest harness over convex/ in an Nx repo', async () => {
      vol.fromJSON({ ...TEMPLATE_FILES, ...HARNESS_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
      const { generateConvex } = await import('../../cli/generators/convex.js');
      await generateConvex('my-project', OUT_DIR, { ...DEFAULT_OPTIONS, monorepo: 'nx' as const });

      expect(vol.existsSync(join(OUT_DIR, 'convex', 'jest.config.ts'))).toBe(true);
      expect(vol.readFileSync(join(OUT_DIR, 'convex', '__tests__', 'fakeConvex.ts'), 'utf8')).toBe(
        '// fake backend for my-project',
      );
      // The backend's own files are still there.
      expect(vol.existsSync(join(OUT_DIR, 'convex', 'schema.ts'))).toBe(true);
    });

    it("leaves it out of a Turborepo repo, whose Vitest would run its Jest suites", async () => {
      vol.fromJSON({ ...TEMPLATE_FILES, ...HARNESS_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
      const { generateConvex } = await import('../../cli/generators/convex.js');
      await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);

      expect(vol.existsSync(join(OUT_DIR, 'convex', 'jest.config.ts'))).toBe(false);
      expect(vol.existsSync(join(OUT_DIR, 'convex', '__tests__'))).toBe(false);
    });

    // Nx's module-boundary rule refuses a relative import of another project,
    // and convex/ has no alias; Turborepo does not load the rule, and ESLint
    // fails on a disable comment for a rule it does not know.
    it("lets the web app's auth actions import the generated api past Nx's boundary rule only", async () => {
      const authActions = () =>
        vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'src', 'lib', 'auth-actions.ts'), 'utf8') as string;
      const { generateConvex } = await import('../../cli/generators/convex.js');

      vol.fromJSON({ ...TEMPLATE_FILES, ...HARNESS_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
      await generateConvex('my-project', OUT_DIR, { ...DEFAULT_OPTIONS, monorepo: 'nx' as const });
      expect(authActions()).toMatch(
        /\n\/\/ eslint-disable-next-line @nx\/enforce-module-boundaries -- .+\nimport \{ api \} from '\.\.\/\.\.\/\.\.\/\.\.\/convex\/_generated\/api';\n/,
      );

      vol.reset();
      vol.fromJSON({ ...TEMPLATE_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
      await generateConvex('my-project', OUT_DIR, DEFAULT_OPTIONS);
      expect(authActions()).toContain("import { api } from '../../../../convex/_generated/api';");
      expect(authActions()).not.toContain('eslint-disable');
    });

    it('throws for an Nx repo when the harness template is missing', async () => {
      vol.fromJSON({ ...TEMPLATE_FILES, [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
      const { generateConvex } = await import('../../cli/generators/convex.js');

      await expect(
        generateConvex('my-project', OUT_DIR, { ...DEFAULT_OPTIONS, monorepo: 'nx' as const }),
      ).rejects.toThrow('[Convex] test harness template directory not found');
    });
  });
});
