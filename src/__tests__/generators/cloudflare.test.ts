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

describe('generateCloudflare', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
  });

  it('resolves without throwing', async () => {
    const { generateCloudflare } = await import('../../cli/generators/cloudflare.js');
    await expect(generateCloudflare('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates wrangler.toml', async () => {
    const { generateCloudflare } = await import('../../cli/generators/cloudflare.js');
    await generateCloudflare('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'wrangler.toml'))).toBe(true);
  });

  it('sets nx build command for nx monorepo', async () => {
    const { generateCloudflare } = await import('../../cli/generators/cloudflare.js');
    await generateCloudflare('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    const content = vol.readFileSync(join(OUT_DIR, 'wrangler.toml'), 'utf8') as string;
    expect(content).toContain('npx nx build web');
  });

  it('sets turbo build command for turborepo', async () => {
    const { generateCloudflare } = await import('../../cli/generators/cloudflare.js');
    await generateCloudflare('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

    const content = vol.readFileSync(join(OUT_DIR, 'wrangler.toml'), 'utf8') as string;
    expect(content).toContain('npx turbo build --filter=web');
  });

  it('includes project name in wrangler.toml', async () => {
    const { generateCloudflare } = await import('../../cli/generators/cloudflare.js');
    await generateCloudflare('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(join(OUT_DIR, 'wrangler.toml'), 'utf8') as string;
    expect(content).toContain('name = "my-project"');
  });
});