import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../../cli/types.js';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
const TEMPLATE_DIR = resolve(dirname(__filename), '../../../templates/apps/web');
const OUT_DIR = '/test-output';

const TEMPLATE_FILES = {
  [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
    name: '{{scope}}/web',
    version: '0.0.1',
    dependencies: { next: '^15.0.0' },
  }),
  [join(TEMPLATE_DIR, 'tsconfig.json')]: '{"extends": "../../tsconfig.base.json"}',
  [join(TEMPLATE_DIR, 'postcss.config.js')]: 'module.exports = {};',
  [join(TEMPLATE_DIR, 'project.json')]: JSON.stringify({ name: '{{projectName}}-web' }),
  [join(TEMPLATE_DIR, 'next.config.ts.tpl')]: "import type { NextConfig } from 'next';\nexport default {} satisfies NextConfig;",
  [join(TEMPLATE_DIR, 'jest.config.ts.tpl')]: 'export default { preset: "ts-jest" };',
  [join(TEMPLATE_DIR, 'playwright.config.ts.tpl')]: 'export default {};',
  [join(TEMPLATE_DIR, '.gitignore')]: '.next/\nnode_modules/',
  [join(TEMPLATE_DIR, 'app/globals.css')]: '@import "tailwindcss";',
  [join(TEMPLATE_DIR, 'app/layout.tsx.tpl')]: 'export default function RootLayout({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }',
  [join(TEMPLATE_DIR, 'app/page.tsx.tpl')]: 'export default function Page() { return <div>{{projectName}}</div>; }',
  [join(TEMPLATE_DIR, 'src/app/page.tsx')]: "import { AuthNav } from './AuthNav';\nexport default function HomePage() { return <AuthNav />; }",
  [join(TEMPLATE_DIR, 'src/app/(auth)/layout.tsx')]: 'export default function AuthLayout() { return null; }',
  [join(TEMPLATE_DIR, 'src/app/(auth)/sign-in/page.tsx')]: "import { useAuth } from '../../../lib/auth-actions';",
};

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return { projectName: 'my-project', monorepo: 'nx', framework: 'nextjs', backend: 'convex', cms: 'none', testing: 'playwright', deployment: 'none', mobile: 'none', packages: { uiLib: true, emailLib: true, llmLib: false }, payments: 'none', observability: 'none', ...overrides };
}

describe('generateNextjsApp', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
    await expect(generateNextjsApp('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates files under apps/web/ in the output directory', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
    await generateNextjsApp('my-project', OUT_DIR, makeOptions());

    const webDir = join(OUT_DIR, 'apps', 'web');
    expect(vol.existsSync(join(webDir, 'package.json'))).toBe(true);
    expect(vol.existsSync(join(webDir, 'tsconfig.json'))).toBe(true);
    expect(vol.existsSync(join(webDir, 'postcss.config.js'))).toBe(true);
    expect(vol.existsSync(join(webDir, 'project.json'))).toBe(true);
  });

  it('strips .tpl suffix from output filenames', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
    await generateNextjsApp('my-project', OUT_DIR, makeOptions());

    const webDir = join(OUT_DIR, 'apps', 'web');
    // .tpl suffix stripped → file should exist without it
    expect(vol.existsSync(join(webDir, 'next.config.ts'))).toBe(true);
    expect(vol.existsSync(join(webDir, 'jest.config.ts'))).toBe(true);
    expect(vol.existsSync(join(webDir, 'playwright.config.ts'))).toBe(true);
    // Original .tpl file should NOT exist in output
    expect(vol.existsSync(join(webDir, 'next.config.ts.tpl'))).toBe(false);
  });

  it('interpolates {{projectName}} and {{scope}} in file contents', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
    await generateNextjsApp('my-project', OUT_DIR, makeOptions());

    const webDir = join(OUT_DIR, 'apps', 'web');
    const pkg = JSON.parse(vol.readFileSync(join(webDir, 'package.json'), 'utf8') as string);
    expect(pkg.name).toBe('@my-project/web');
  });

  it('creates nested directories (app/)', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
    await generateNextjsApp('my-project', OUT_DIR, makeOptions());

    const webDir = join(OUT_DIR, 'apps', 'web');
    expect(vol.existsSync(join(webDir, 'app', 'globals.css'))).toBe(true);
    // .tpl stripped for nested files
    expect(vol.existsSync(join(webDir, 'app', 'layout.tsx'))).toBe(true);
    expect(vol.existsSync(join(webDir, 'app', 'page.tsx'))).toBe(true);
  });

  // The home page renders <AuthNav />, and the auth pages call
  // lib/auth-actions. Convex and Supabase write both for their auth; Prisma
  // and Drizzle are database layers with no auth to call.
  describe.each(['prisma', 'drizzle'] as const)('with %s, which has no auth provider', (backend) => {
    it('leaves the auth pages out', async () => {
      vol.fromJSON(TEMPLATE_FILES);
      const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
      await generateNextjsApp('my-project', OUT_DIR, makeOptions({ backend }));

      const appDir = join(OUT_DIR, 'apps', 'web', 'src', 'app');
      expect(vol.existsSync(join(appDir, '(auth)'))).toBe(false);
      expect(vol.existsSync(join(appDir, 'page.tsx'))).toBe(true);
    });

    it('writes the AuthNav the home page imports, rendering nothing', async () => {
      vol.fromJSON(TEMPLATE_FILES);
      const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
      await generateNextjsApp('my-project', OUT_DIR, makeOptions({ backend }));

      const nav = vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'src', 'app', 'AuthNav.tsx'), 'utf8') as string;
      expect(nav).toMatch(/^export function AuthNav\(\)/m);
      expect(nav).toMatch(/return null;/);
      // Nothing to import: no auth client, and no auth page to link to.
      expect(nav).not.toMatch(/^import /m);
    });
  });

  describe.each(['convex', 'supabase'] as const)('with %s', (backend) => {
    it('keeps the auth pages, and leaves AuthNav to the backend generator', async () => {
      vol.fromJSON(TEMPLATE_FILES);
      const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
      await generateNextjsApp('my-project', OUT_DIR, makeOptions({ backend }));

      const appDir = join(OUT_DIR, 'apps', 'web', 'src', 'app');
      expect(vol.existsSync(join(appDir, '(auth)', 'sign-in', 'page.tsx'))).toBe(true);
      expect(vol.existsSync(join(appDir, '(auth)', 'layout.tsx'))).toBe(true);
      expect(vol.existsSync(join(appDir, 'AuthNav.tsx'))).toBe(false);
    });
  });

  it('throws when template directory does not exist', async () => {
    // Empty vol — no template
    const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
    await expect(generateNextjsApp('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
      '[Next.js] web template directory not found',
    );
  });
});
