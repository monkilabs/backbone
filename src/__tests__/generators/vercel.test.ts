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

describe('generateVercel', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
  });

  it('resolves without throwing', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await expect(generateVercel('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates vercel.json', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await generateVercel('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'vercel.json'))).toBe(true);
  });

  it('sets outputDirectory to apps/web/.next for nextjs', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await generateVercel('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    const content = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const config = JSON.parse(content);
    expect(config.outputDirectory).toBe('apps/web/.next');
  });

  it('sets outputDirectory to apps/web/dist for astro', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await generateVercel('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));
    const content = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const config = JSON.parse(content);
    expect(config.outputDirectory).toBe('apps/web/dist');
  });

  it('sets buildCommand for nx monorepo', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await generateVercel('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));
    const content = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const config = JSON.parse(content);
    expect(config.buildCommand).toBe('npx nx build web');
  });

  it('sets buildCommand for turborepo monorepo', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await generateVercel('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    const content = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const config = JSON.parse(content);
    expect(config.buildCommand).toBe('npx turbo build --filter=web');
  });

  it('includes ignoreCommand only for turborepo', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');

    await generateVercel('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    const turboContent = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const turboConfig = JSON.parse(turboContent);
    expect(turboConfig.ignoreCommand).toBeDefined();

    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
    await generateVercel('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));
    const nxContent = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const nxConfig = JSON.parse(nxContent);
    expect(nxConfig.ignoreCommand).toBeUndefined();
  });

  it('includes framework field matching the chosen framework', async () => {
    const { generateVercel } = await import('../../cli/generators/vercel.js');
    await generateVercel('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    const content = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const config = JSON.parse(content);
    expect(config.framework).toBe('nextjs');

    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
    await generateVercel('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));
    const astroContent = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
    const astroConfig = JSON.parse(astroContent);
    expect(astroConfig.framework).toBe('astro');
  });

  describe('monorepo × framework combo matrix', () => {
    const combos = [
      { monorepo: 'nx' as const, framework: 'nextjs' as const, expectedBuild: 'npx nx build web', expectedOutput: 'apps/web/.next' },
      { monorepo: 'nx' as const, framework: 'astro' as const, expectedBuild: 'npx nx build web', expectedOutput: 'apps/web/dist' },
      { monorepo: 'turborepo' as const, framework: 'nextjs' as const, expectedBuild: 'npx turbo build --filter=web', expectedOutput: 'apps/web/.next' },
      { monorepo: 'turborepo' as const, framework: 'astro' as const, expectedBuild: 'npx turbo build --filter=web', expectedOutput: 'apps/web/dist' },
    ];

    for (const { monorepo, framework, expectedBuild, expectedOutput } of combos) {
      it(`${monorepo} + ${framework}: correct buildCommand and outputDirectory`, async () => {
        const { generateVercel } = await import('../../cli/generators/vercel.js');
        await generateVercel('my-project', OUT_DIR, makeOptions({ monorepo, framework }));
        const content = vol.readFileSync(join(OUT_DIR, 'vercel.json'), 'utf8') as string;
        const config = JSON.parse(content);
        expect(config.buildCommand).toBe(expectedBuild);
        expect(config.outputDirectory).toBe(expectedOutput);
      });
    }
  });
});
