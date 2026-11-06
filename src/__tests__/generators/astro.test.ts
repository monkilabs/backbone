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
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'none',
    mobile: 'none',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'none',
    observability: 'none',
    ...overrides,
  };
}
describe('generateAstroApp', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await expect(generateAstroApp('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates package.json with correct name', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await generateAstroApp('my-project', OUT_DIR, makeOptions());

    const pkgPath = join(OUT_DIR, 'apps', 'web', 'package.json');
    expect(vol.existsSync(pkgPath)).toBe(true);
    const pkg = JSON.parse(vol.readFileSync(pkgPath, 'utf8') as string);
    expect(pkg.name).toBe('@my-project/web');
    expect(pkg.dependencies).toHaveProperty('astro');
  });

  it('creates astro.config.mjs', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await generateAstroApp('my-project', OUT_DIR, makeOptions());

    const configPath = join(OUT_DIR, 'apps', 'web', 'astro.config.mjs');
    expect(vol.existsSync(configPath)).toBe(true);
    const content = vol.readFileSync(configPath, 'utf8') as string;
    expect(content).toContain('@astrojs/node');
  });

  it('creates index.astro with project name', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await generateAstroApp('my-project', OUT_DIR, makeOptions());

    const astroPath = join(OUT_DIR, 'apps', 'web', 'src', 'pages', 'index.astro');
    expect(vol.existsSync(astroPath)).toBe(true);
    const content = vol.readFileSync(astroPath, 'utf8') as string;
    expect(content).toContain('my-project');
  });

  it('creates project.json for nx monorepo', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await generateAstroApp('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    const projectJsonPath = join(OUT_DIR, 'apps', 'web', 'project.json');
    expect(vol.existsSync(projectJsonPath)).toBe(true);
  });

  it('type-checks the app, .astro files included, as an Nx target', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await generateAstroApp('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    // CI runs `nx affected -t typecheck`, which skips a project without the target.
    const project = JSON.parse(vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'project.json'), 'utf8') as string);
    expect(project.targets.typecheck.options).toEqual({ command: 'astro check', cwd: 'apps/web' });
    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'package.json'), 'utf8') as string);
    expect(pkg.devDependencies).toHaveProperty(['@astrojs/check']);
    expect(pkg.scripts.typecheck).toBe('astro check');
  });

  it('does NOT create project.json for turborepo monorepo', async () => {
    const { generateAstroApp } = await import('../../cli/generators/astro.js');
    await generateAstroApp('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

    const projectJsonPath = join(OUT_DIR, 'apps', 'web', 'project.json');
    expect(vol.existsSync(projectJsonPath)).toBe(false);
  });
});
