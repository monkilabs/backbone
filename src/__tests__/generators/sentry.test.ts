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

describe('generateSentry', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(join(OUT_DIR, 'apps', 'web'), { recursive: true });
    vol.writeFileSync(join(OUT_DIR, 'package.json'), JSON.stringify({ dependencies: {} }));
  });

  it('resolves without throwing', async () => {
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await expect(generateSentry('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates sentry.client.config.ts for nextjs', async () => {
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await generateSentry('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    expect(vol.existsSync(join(OUT_DIR, 'apps', 'web', 'sentry.client.config.ts'))).toBe(true);
  });

  it('creates sentry.server.config.ts for nextjs', async () => {
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await generateSentry('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));
    expect(vol.existsSync(join(OUT_DIR, 'apps', 'web', 'sentry.server.config.ts'))).toBe(true);
  });

  it('uses @sentry/nextjs for nextjs', async () => {
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await generateSentry('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));

    const content = vol.readFileSync(
      join(OUT_DIR, 'apps', 'web', 'sentry.client.config.ts'),
      'utf8',
    ) as string;
    expect(content).toContain('@sentry/nextjs');
  });

  it('uses @sentry/astro for astro', async () => {
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await generateSentry('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));

    const content = vol.readFileSync(
      join(OUT_DIR, 'apps', 'web', 'sentry.client.config.ts'),
      'utf8',
    ) as string;
    expect(content).toContain('@sentry/astro');
  });

  it('adds sentry package to root package.json', async () => {
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await generateSentry('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies?.['@sentry/nextjs']).toBe('^9.0.0');
  });

  it('handles root package.json without dependencies key', async () => {
    vol.writeFileSync(join(OUT_DIR, 'package.json'), JSON.stringify({}));
    const { generateSentry } = await import('../../cli/generators/sentry.js');
    await expect(generateSentry('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies?.['@sentry/nextjs']).toBe('^9.0.0');
  });
});