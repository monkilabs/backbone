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

describe('generateNetlify', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
  });

  it('resolves without throwing', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await expect(generateNetlify('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates netlify.toml', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'netlify.toml'))).toBe(true);
  });

  it('sets publish to apps/web/.next for nextjs', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).toContain('apps/web/.next');
  });

  it('sets publish to apps/web/dist for astro', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).toContain('apps/web/dist');
  });

  it('sets command for nx monorepo', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).toContain('npx nx build web');
  });

  it('sets command for turborepo monorepo', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).toContain('npx turbo build --filter=web');
  });

  it('does not include [[redirects]] section', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions());
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).not.toContain('[[redirects]]');
  });

  it('includes @netlify/plugin-nextjs for nextjs framework', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).toContain('@netlify/plugin-nextjs');
  });

  it('does not include nextjs plugin for astro framework', async () => {
    const { generateNetlify } = await import('../../cli/generators/netlify.js');
    await generateNetlify('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));
    const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
    expect(content).not.toContain('@netlify/plugin-nextjs');
  });

  describe('monorepo × framework combo matrix', () => {
    const combos = [
      { monorepo: 'nx' as const, framework: 'nextjs' as const, expectedCommand: 'npx nx build web', expectedPublish: 'apps/web/.next' },
      { monorepo: 'nx' as const, framework: 'astro' as const, expectedCommand: 'npx nx build web', expectedPublish: 'apps/web/dist' },
      { monorepo: 'turborepo' as const, framework: 'nextjs' as const, expectedCommand: 'npx turbo build --filter=web', expectedPublish: 'apps/web/.next' },
      { monorepo: 'turborepo' as const, framework: 'astro' as const, expectedCommand: 'npx turbo build --filter=web', expectedPublish: 'apps/web/dist' },
    ];

    for (const { monorepo, framework, expectedCommand, expectedPublish } of combos) {
      it(`${monorepo} + ${framework}: correct command and publish`, async () => {
        const { generateNetlify } = await import('../../cli/generators/netlify.js');
        await generateNetlify('my-project', OUT_DIR, makeOptions({ monorepo, framework }));
        const content = vol.readFileSync(join(OUT_DIR, 'netlify.toml'), 'utf8') as string;
        expect(content).toContain(expectedCommand);
        expect(content).toContain(expectedPublish);
      });
    }
  });
});
