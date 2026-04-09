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
describe('generateSanity', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    const { generateSanity } = await import('../../cli/generators/sanity.js');
    await expect(generateSanity('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates package.json in backend/sanity/', async () => {
    const { generateSanity } = await import('../../cli/generators/sanity.js');
    await generateSanity('my-project', OUT_DIR, makeOptions());

    const pkgPath = join(OUT_DIR, 'backend', 'sanity', 'package.json');
    expect(vol.existsSync(pkgPath)).toBe(true);
    const pkg = JSON.parse(vol.readFileSync(pkgPath, 'utf8') as string);
    expect(pkg.name).toBe('@my-project/sanity');
    expect(pkg.dependencies).toHaveProperty('sanity');
  });

  it('creates sanity.config.ts with project name', async () => {
    const { generateSanity } = await import('../../cli/generators/sanity.js');
    await generateSanity('my-project', OUT_DIR, makeOptions());

    const configPath = join(OUT_DIR, 'backend', 'sanity', 'sanity.config.ts');
    expect(vol.existsSync(configPath)).toBe(true);
    const content = vol.readFileSync(configPath, 'utf8') as string;
    expect(content).toContain('my-project');
  });

  it('creates sanity.cli.ts', async () => {
    const { generateSanity } = await import('../../cli/generators/sanity.js');
    await generateSanity('my-project', OUT_DIR, makeOptions());

    const cliPath = join(OUT_DIR, 'backend', 'sanity', 'sanity.cli.ts');
    expect(vol.existsSync(cliPath)).toBe(true);
  });

  it('creates project.json for nx monorepo', async () => {
    const { generateSanity } = await import('../../cli/generators/sanity.js');
    await generateSanity('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    const projectJsonPath = join(OUT_DIR, 'backend', 'sanity', 'project.json');
    expect(vol.existsSync(projectJsonPath)).toBe(true);
  });

  it('does NOT create project.json for turborepo monorepo', async () => {
    const { generateSanity } = await import('../../cli/generators/sanity.js');
    await generateSanity('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

    const projectJsonPath = join(OUT_DIR, 'backend', 'sanity', 'project.json');
    expect(vol.existsSync(projectJsonPath)).toBe(false);
  });
});
