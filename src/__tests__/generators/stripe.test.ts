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

describe('generateStripe', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
    vol.writeFileSync(join(OUT_DIR, 'package.json'), JSON.stringify({ dependencies: {} }));
  });

  it('resolves without throwing', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await expect(generateStripe('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates packages/stripe/package.json', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await generateStripe('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'packages', 'stripe', 'package.json'))).toBe(true);
  });

  it('creates packages/stripe/src/index.ts', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await generateStripe('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'packages', 'stripe', 'src', 'index.ts'))).toBe(true);
  });

  it('creates packages/stripe/src/webhook.ts', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await generateStripe('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'packages', 'stripe', 'src', 'webhook.ts'))).toBe(true);
  });

  it('adds stripe to root package.json dependencies', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await generateStripe('my-project', OUT_DIR, makeOptions());

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies?.stripe).toBe('^17.0.0');
  });

  it('handles root package.json without dependencies key', async () => {
    vol.writeFileSync(join(OUT_DIR, 'package.json'), JSON.stringify({}));
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await expect(generateStripe('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies?.stripe).toBe('^17.0.0');
  });

  it('webhook validates stripe-signature header', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await generateStripe('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(
      join(OUT_DIR, 'packages', 'stripe', 'src', 'webhook.ts'),
      'utf8',
    ) as string;
    expect(content).toContain('stripe-signature');
    expect(content).toContain('constructEvent');
    expect(content).toContain('getStripe()');
  });

  it('uses lazy initialization for Stripe client', async () => {
    const { generateStripe } = await import('../../cli/generators/stripe.js');
    await generateStripe('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(
      join(OUT_DIR, 'packages', 'stripe', 'src', 'index.ts'),
      'utf8',
    ) as string;
    expect(content).toContain('getStripe');
    expect(content).not.toContain('if (!process.env.STRIPE_SECRET_KEY)');
  });
});