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
const DOCS_DIR = resolve(dirname(__filename), '../../../templates/docs');
const OUT_DIR = '/test-output';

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
    [join(DOCS_DIR, 'README.md')]: '# Docs index',
    [join(DOCS_DIR, 'HLD.md')]: '# {{projectName}} — High-Level Design',
    [join(DOCS_DIR, 'LLD.md')]: '# {{projectName}} — Low-Level Design',
    [join(DOCS_DIR, 'env-vars-management.md')]: '# Environment variables',
    [join(DOCS_DIR, 'architecture/README.md')]: '# Architecture docs',
    [join(DOCS_DIR, 'architecture/adr-0001-shared-nx-libraries.md')]: '# ADR-0001 for {{scope}}/features',
    [join(OUT_DIR, '.keep')]: '',
  });
}

describe('generateDocs', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('writes the base docs with project-name interpolation', async () => {
    seed();
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await generateDocs('my-project', OUT_DIR, makeOptions());

    const hld = vol.readFileSync(join(OUT_DIR, 'docs/HLD.md'), 'utf8') as string;
    expect(hld).toContain('# my-project — High-Level Design');
    expect(vol.existsSync(join(OUT_DIR, 'docs/LLD.md'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'docs/env-vars-management.md'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'docs/README.md'))).toBe(true);
  });

  it('writes the architecture ADR only for the monkilabs preset', async () => {
    seed();
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await generateDocs('my-project', OUT_DIR, makeOptions());

    const adr = vol.readFileSync(
      join(OUT_DIR, 'docs/architecture/adr-0001-shared-nx-libraries.md'),
      'utf8',
    ) as string;
    expect(adr).toContain('@my-project/features');

    vol.reset();
    seed();
    await generateDocs('my-project', OUT_DIR, makeOptions({ preset: undefined }));
    expect(vol.existsSync(join(OUT_DIR, 'docs/architecture'))).toBe(false);
    expect(vol.existsSync(join(OUT_DIR, 'docs/HLD.md'))).toBe(true);
  });

  it('throws when the docs template directory is missing', async () => {
    vol.fromJSON({ [join(OUT_DIR, '.keep')]: '' });
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await expect(generateDocs('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
      /template directory not found/,
    );
  });
});
