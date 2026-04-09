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

describe('generateContentful', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await expect(generateContentful('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates package.json in backend/contentful/', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'contentful', 'package.json'))).toBe(true);
  });

  it('creates client.ts with process.env for nextjs', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'contentful', 'client.ts'), 'utf8') as string;
    expect(content).toContain('process.env');
  });

  it('creates client.ts with import.meta.env for astro', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'contentful', 'client.ts'), 'utf8') as string;
    expect(content).toContain('import.meta.env');
  });

  it('creates src/types/.gitkeep', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'contentful', 'src', 'types', '.gitkeep'))).toBe(true);
  });

  it('creates project.json for nx', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'contentful', 'project.json'))).toBe(true);
  });

  it('does NOT create project.json for turborepo', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'contentful', 'project.json'))).toBe(false);
  });

  it('creates scripts/generate-types.mjs', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'contentful', 'scripts', 'generate-types.mjs'))).toBe(true);
  });

  it('package.json generate-types script uses node scripts/generate-types.mjs', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions());
    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'backend', 'contentful', 'package.json'), 'utf8') as string);
    expect(pkg.scripts['generate-types']).toBe('node scripts/generate-types.mjs');
  });

  it('client.ts exports getContentfulClient function for nextjs', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'contentful', 'client.ts'), 'utf8') as string;
    expect(content).toContain('export function getContentfulClient');
  });

  it('client.ts exports getContentfulClient function for astro', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));
    const content = vol.readFileSync(join(OUT_DIR, 'backend', 'contentful', 'client.ts'), 'utf8') as string;
    expect(content).toContain('export function getContentfulClient');
  });

  it('uses globalThis caching pattern instead of module-level let', async () => {
    vol.fromJSON({});
    const { generateContentful } = await import('../../cli/generators/contentful.js');
    await generateContentful('my-project', OUT_DIR, makeOptions());
    const clientPath = join(OUT_DIR, 'backend', 'contentful', 'client.ts');
    const content = vol.readFileSync(clientPath, 'utf8') as string;
    expect(content).toContain('Symbol.for');
    expect(content).toContain('globalThis');
    expect(content).not.toMatch(/^let _client/m);
  });
});
