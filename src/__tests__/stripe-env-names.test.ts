import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateEnvSetup } from '../cli/generators/env-setup.js';
import { generateReadme } from '../cli/generators/readme.js';
import type { CliOptions } from '../cli/types.js';

/*
 * The Stripe variables convex/stripe.ts reads must be the ones the generated
 * env docs and README tell the developer to set. They once named
 * STRIPE_PRICE_ID_MONTHLY while the code read STRIPE_PRO_MONTHLY_PRICE_ID, so
 * a project set up by the docs had checkout without a price.
 */

const STRIPE_TS = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/backend/convex/stripe.ts');
const OPTIONS: CliOptions = {
  projectName: 'app',
  monorepo: 'nx',
  framework: 'nextjs',
  backend: 'convex',
  cms: 'none',
  testing: 'playwright',
  deployment: 'dokku',
  mobile: 'none',
  packages: { uiLib: true, emailLib: true, llmLib: false },
  payments: 'stripe',
  observability: 'none',
};

let out: string;
let stripeVars: string[];
beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'backbone-stripe-env-'));
  await generateEnvSetup('app', out, OPTIONS);
  await generateReadme('app', out, OPTIONS);
  const source = await readFile(STRIPE_TS, 'utf8');
  stripeVars = [...new Set([...source.matchAll(/process\.env\.(STRIPE_[A-Z_]+)/g)].map((match) => match[1]!))];
});
afterAll(async () => {
  await rm(out, { recursive: true, force: true });
});

describe('Stripe env var names', () => {
  it('finds the variables convex/stripe.ts reads', () => {
    expect(stripeVars).toEqual(expect.arrayContaining(['STRIPE_SECRET_KEY', 'STRIPE_PRO_MONTHLY_PRICE_ID']));
  });

  it.each(['.env.local.example', 'README.md'])('names every one of them in %s', async (file) => {
    const text = await readFile(join(out, file), 'utf8');

    for (const name of stripeVars) expect(text, name).toContain(name);
  });
});
