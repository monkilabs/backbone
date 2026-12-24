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
const TEMPLATE_DIR = resolve(dirname(__filename), '../../../templates/nx');
const OUT_DIR = '/test-output/my-project';

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'none',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'none',
    observability: 'none',
    ...overrides,
  };
}

// Pre-built template fixture
const TEMPLATE_FILES = {
  [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
    name: '{{projectName}}',
    version: '0.0.1',
    private: true,
    dependencies: {
      'next': '^16.0.0',
      'react': '^19.0.0',
      '@ionic/react': '^9.0.0',
      '@ionic/react-router': '^9.0.0',
      '@capacitor/core': '^8.0.0',
      '@capacitor/android': '^8.0.0',
      'react-router': '^7.15.0',
      'react-router-dom': '^7.15.0',
      'resend': '^6.0.0',
    },
    devDependencies: {
      nx: '^24.1.1',
      '@nx/next': '^24.1.1',
      '@capacitor/cli': '^8.0.0',
    },
    overrides: { 'minimatch@11': '^11.0.10', 'tar@7': '^8.1.6' },
  }),
  [join(TEMPLATE_DIR, 'nx.json')]: '{"$schema": "nx-schema.json"}',
  [join(TEMPLATE_DIR, 'tsconfig.base.json')]: '{"compilerOptions": {}}',
  [join(TEMPLATE_DIR, 'README.md')]: '# {{projectName}}\n\nWelcome to {{projectName}}!',
  [join(TEMPLATE_DIR, '_gitignore')]: 'node_modules/\ndist/',
  [join(TEMPLATE_DIR, '_npmrc')]: 'legacy-peer-deps=true\n',
  [join(TEMPLATE_DIR, '.env.d', '_gitignore')]: '*\n!.gitignore\n',
};

describe('generateNxWorkspace', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await expect(generateNxWorkspace('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates all template files in output directory', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'package.json'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'nx.json'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'tsconfig.base.json'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'README.md'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, '.gitignore'))).toBe(true);
  });

  // npm pack leaves .npmrc out of every package and reads a .gitignore as
  // ignore rules, so these ship under an underscore name.
  it.each([
    ['_gitignore', '.gitignore'],
    ['_npmrc', '.npmrc'],
    ['.env.d/_gitignore', '.env.d/.gitignore'],
  ])('writes the template %s as %s', async (template, written) => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions());

    expect(vol.readFileSync(join(OUT_DIR, written), 'utf8')).toBe(TEMPLATE_FILES[join(TEMPLATE_DIR, template)]);
    expect(vol.existsSync(join(OUT_DIR, template))).toBe(false);
  });

  it('interpolates {{projectName}} in file contents', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions());

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.name).toBe('my-project');

    const readme = vol.readFileSync(join(OUT_DIR, 'README.md'), 'utf8') as string;
    expect(readme).toContain('my-project');
    expect(readme).not.toContain('{{projectName}}');
  });

  // An Nx scaffold installs from the root package.json only. Without
  // @astrojs/check there, the web app's `astro check` stops to ask whether to
  // install it, and a CI run hangs.
  it('installs @astrojs/check at the root for an Astro web app', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions({ framework: 'astro', mobile: 'none' }));

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.devDependencies).toHaveProperty(['@astrojs/check']);
  });

  // Mobile Build runs `cap add android`, which needs the platform package
  // (MON-791); a workspace without the mobile app must not carry it.
  it('keeps @capacitor/android with the Ionic app and drops it without one', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions({ mobile: 'ionic' }));
    const withMobile = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(withMobile.dependencies).toHaveProperty(['@capacitor/android']);
    expect(withMobile.devDependencies).toHaveProperty(['@capacitor/cli']);
    expect(withMobile.overrides).toHaveProperty(['tar@7']);

    vol.reset();
    vol.fromJSON(TEMPLATE_FILES);
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions({ mobile: 'none' }));
    const withoutMobile = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(withoutMobile.dependencies).not.toHaveProperty(['@capacitor/android']);
    expect(withoutMobile.dependencies).not.toHaveProperty(['@capacitor/core']);
    // The router comes with @ionic/react-router, which names both as peers.
    for (const name of ['@ionic/react', '@ionic/react-router', 'react-router', 'react-router-dom']) {
      expect(withMobile.dependencies).toHaveProperty([name]);
      expect(withoutMobile.dependencies).not.toHaveProperty([name]);
    }
    expect(withoutMobile.devDependencies).not.toHaveProperty(['@capacitor/cli']);
    expect(withoutMobile.overrides).not.toHaveProperty(['tar@7']);
    expect(withoutMobile.overrides).toHaveProperty(['minimatch@11']);
  });

  it('creates required stub directories', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions());

    for (const stub of ['apps', 'packages', 'docs']) {
      expect(vol.existsSync(join(OUT_DIR, stub))).toBe(true);
    }
  });

  it('succeeds even when output directory already exists (guard removed — create.ts handles this)', async () => {
    vol.fromJSON({ ...TEMPLATE_FILES, [`${OUT_DIR}/.keep`]: '' });
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await expect(generateNxWorkspace('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('still creates stub dirs even when template directory is missing', async () => {
    // Empty vol — no template files
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('my-project', OUT_DIR, makeOptions());

    for (const stub of ['apps', 'packages', 'docs']) {
      expect(vol.existsSync(join(OUT_DIR, stub))).toBe(true);
    }
  });

  it('uses the provided project name in generated package.json name', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
    await generateNxWorkspace('awesome-app', `${OUT_DIR}-other`, makeOptions({ projectName: 'awesome-app' }));

    const pkg = JSON.parse(
      vol.readFileSync(join(`${OUT_DIR}-other`, 'package.json'), 'utf8') as string,
    );
    expect(pkg.name).toBe('awesome-app');
  });
});
