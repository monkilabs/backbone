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

describe('generateStrapi', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await expect(generateStrapi('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates package.json in backend/strapi/', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await generateStrapi('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'strapi', 'package.json'))).toBe(true);
  });

  it('creates config/database.ts with StrapiEnv interface', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await generateStrapi('my-project', OUT_DIR, makeOptions());
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'strapi', 'config', 'database.ts'), 'utf8') as string;
    expect(content).toContain('StrapiEnv');
  });

  it('database.ts contains project name in DATABASE_NAME', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await generateStrapi('my-project', OUT_DIR, makeOptions());
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'strapi', 'config', 'database.ts'), 'utf8') as string;
    expect(content).toContain('my_project');
  });

  it('replaces hyphens with underscores in DATABASE_NAME', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await generateStrapi('my-project', OUT_DIR, makeOptions());
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'strapi', 'config', 'database.ts'), 'utf8') as string;
    expect(content).toContain("env('DATABASE_NAME', 'my_project')");
    expect(content).not.toContain("'my-project'");
  });

  it('creates project.json for nx', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await generateStrapi('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'strapi', 'project.json'))).toBe(true);
  });

  it('does NOT create project.json for turborepo', async () => {
    vol.fromJSON({});
    const { generateStrapi } = await import('../../cli/generators/strapi.js');
    await generateStrapi('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'strapi', 'project.json'))).toBe(false);
  });
});
