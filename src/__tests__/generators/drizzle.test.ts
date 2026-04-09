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

describe('generateDrizzle', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
    vol.writeFileSync(
      join(OUT_DIR, 'package.json'),
      JSON.stringify({ dependencies: {}, devDependencies: {} }),
    );
  });

  it('resolves without throwing', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await expect(generateDrizzle('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates backend/drizzle/package.json', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await generateDrizzle('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'drizzle', 'package.json'))).toBe(true);
  });

  it('creates backend/drizzle/drizzle.config.ts', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await generateDrizzle('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'drizzle', 'drizzle.config.ts'))).toBe(true);
  });

  it('creates backend/drizzle/schema.ts', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await generateDrizzle('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'drizzle', 'schema.ts'))).toBe(true);
  });

  it('creates project.json for nx monorepo', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await generateDrizzle('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'drizzle', 'project.json'))).toBe(true);
  });

  it('does not create project.json for turborepo', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await generateDrizzle('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    expect(vol.existsSync(join(OUT_DIR, 'backend', 'drizzle', 'project.json'))).toBe(false);
  });

  it('adds drizzle-orm to root package.json dependencies', async () => {
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await generateDrizzle('my-project', OUT_DIR, makeOptions());

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies?.['drizzle-orm']).toBe('^0.39.0');
  });

  it('handles root package.json without dependencies key', async () => {
    vol.writeFileSync(join(OUT_DIR, 'package.json'), JSON.stringify({}));
    const { generateDrizzle } = await import('../../cli/generators/drizzle.js');
    await expect(generateDrizzle('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies?.['drizzle-orm']).toBe('^0.39.0');
    expect(pkg.devDependencies?.['drizzle-kit']).toBe('^0.30.0');
  });
});