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
const TEMPLATES_ROOT = resolve(dirname(__filename), '../../../templates');
const PACKAGES_DIR = join(TEMPLATES_ROOT, 'packages');
const PRESET_DIR = join(TEMPLATES_ROOT, 'preset');
const OUT_DIR = '/test-output';

const TEMPLATE_FILES = {
  // one representative file per shared package
  [join(PACKAGES_DIR, 'platform/src/index.ts')]: "export const pkg = '{{scope}}/platform';",
  [join(PACKAGES_DIR, 'platform/project.json')]: '{"name":"platform","tags":["scope:shared","type:util"]}',
  [join(PACKAGES_DIR, 'i18n/src/index.ts')]: "export const pkg = '{{scope}}/i18n';",
  [join(PACKAGES_DIR, 'util/src/index.ts')]: "export const pkg = '{{scope}}/util';",
  [join(PACKAGES_DIR, 'api/src/index.ts')]: "export { api } from '../../../convex/_generated/api';",
  [join(PACKAGES_DIR, 'domain/src/index.ts')]: "export const pkg = '{{scope}}/domain';",
  [join(PACKAGES_DIR, 'features/src/index.ts')]: "export const pkg = '{{scope}}/features';",
  // ui/email/llm live in the same templates/packages dir but belong to other generators
  [join(PACKAGES_DIR, 'ui/src/index.ts')]: 'export const ui = true;',
  // preset overlays
  [join(PRESET_DIR, 'web/src/app/layout.tsx')]: 'export default function RootLayout() { return null; } // {{projectName}}',
  [join(PRESET_DIR, 'web/src/app/(auth)/sign-in/page.tsx')]: "import { SignInScreen } from '{{scope}}/features';",
  [join(PRESET_DIR, 'mobile/src/pages/Home.tsx')]: "import { SignInScreen } from '{{scope}}/features';",
};

const BASE_TSCONFIG = JSON.stringify({
  compilerOptions: { paths: { '@ui': ['packages/ui/src/index.ts'] } },
});

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'coolify',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'stripe',
    observability: 'none',
    preset: 'monkilabs',
    ...overrides,
  };
}

function seed() {
  vol.fromJSON({
    ...TEMPLATE_FILES,
    [join(OUT_DIR, 'tsconfig.base.json')]: BASE_TSCONFIG,
    [join(OUT_DIR, 'apps/web/src/lib/auth-actions.ts')]: 'export function useAuth() {}',
  });
}

describe('generateSharedLibs', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('copies all six shared packages with scope interpolation', async () => {
    seed();
    const { generateSharedLibs } = await import('../../cli/generators/shared-libs.js');
    await generateSharedLibs('my-project', OUT_DIR, makeOptions());

    for (const pkg of ['platform', 'i18n', 'util', 'api', 'domain', 'features']) {
      expect(vol.existsSync(join(OUT_DIR, 'packages', pkg, 'src/index.ts'))).toBe(true);
    }
    const platformIndex = vol.readFileSync(join(OUT_DIR, 'packages/platform/src/index.ts'), 'utf8') as string;
    expect(platformIndex).toContain('@my-project/platform');
  });

  it('overlays the web app and removes the standalone auth-actions', async () => {
    seed();
    const { generateSharedLibs } = await import('../../cli/generators/shared-libs.js');
    await generateSharedLibs('my-project', OUT_DIR, makeOptions());

    const signIn = vol.readFileSync(join(OUT_DIR, 'apps/web/src/app/(auth)/sign-in/page.tsx'), 'utf8') as string;
    expect(signIn).toContain("from '@my-project/features'");
    expect(vol.existsSync(join(OUT_DIR, 'apps/web/src/lib/auth-actions.ts'))).toBe(false);
  });

  it('overlays the mobile app only when ionic is selected', async () => {
    seed();
    const { generateSharedLibs } = await import('../../cli/generators/shared-libs.js');
    await generateSharedLibs('my-project', OUT_DIR, makeOptions({ mobile: 'none' }));
    expect(vol.existsSync(join(OUT_DIR, 'apps/mobile/src/pages/Home.tsx'))).toBe(false);

    vol.reset();
    seed();
    await generateSharedLibs('my-project', OUT_DIR, makeOptions({ mobile: 'ionic' }));
    expect(vol.existsSync(join(OUT_DIR, 'apps/mobile/src/pages/Home.tsx'))).toBe(true);
  });

  it('patches tsconfig.base.json with shared-lib path aliases', async () => {
    seed();
    const { generateSharedLibs } = await import('../../cli/generators/shared-libs.js');
    await generateSharedLibs('my-project', OUT_DIR, makeOptions());

    const tsconfig = JSON.parse(vol.readFileSync(join(OUT_DIR, 'tsconfig.base.json'), 'utf8') as string) as {
      compilerOptions: { paths: Record<string, string[]> };
    };
    const paths = tsconfig.compilerOptions.paths;
    expect(paths['@ui']).toEqual(['packages/ui/src/index.ts']);
    for (const pkg of ['platform', 'i18n', 'util', 'api', 'domain', 'features']) {
      expect(paths[`@my-project/${pkg}`]).toEqual([`packages/${pkg}/src/index.ts`]);
    }
    expect(paths['@llm']).toEqual(['packages/llm/src/index.ts']);
    expect(paths['@email']).toEqual(['packages/email/src/index.ts']);
  });

  it('skips @llm/@email aliases when those packages are deselected', async () => {
    seed();
    const { generateSharedLibs } = await import('../../cli/generators/shared-libs.js');
    await generateSharedLibs('my-project', OUT_DIR, makeOptions({
      packages: { uiLib: true, emailLib: false, llmLib: false },
    }));

    const tsconfig = JSON.parse(vol.readFileSync(join(OUT_DIR, 'tsconfig.base.json'), 'utf8') as string) as {
      compilerOptions: { paths: Record<string, string[]> };
    };
    expect(tsconfig.compilerOptions.paths['@llm']).toBeUndefined();
    expect(tsconfig.compilerOptions.paths['@email']).toBeUndefined();
  });

  it('throws when the template directories are missing', async () => {
    vol.fromJSON({ [join(OUT_DIR, 'tsconfig.base.json')]: BASE_TSCONFIG });
    const { generateSharedLibs } = await import('../../cli/generators/shared-libs.js');
    await expect(generateSharedLibs('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
      /template directory not found/,
    );
  });
});
