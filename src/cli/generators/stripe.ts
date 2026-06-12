import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';
import { TEMPLATE_VERSIONS } from '../versions.js';

export async function generateStripe(
  projectName: string,
  outDir: string,
  _options: CliOptions,
): Promise<void> {
  const stripeDir = join(outDir, 'packages', 'stripe');
  const srcDir = join(stripeDir, 'src');
  await mkdir(srcDir, { recursive: true });

  await writeFile(
    join(stripeDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/stripe`,
        version: '0.1.0',
        private: true,
        main: './src/index.ts',
        dependencies: {
          stripe: TEMPLATE_VERSIONS.stripe,
        },
        devDependencies: {
          '@types/node': '^22.0.0',
          typescript: TEMPLATE_VERSIONS.typescript,
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(srcDir, 'index.ts'),
    `import Stripe from 'stripe';

let _stripe: Stripe | undefined;

/** Returns a lazily-initialized Stripe client. Throws if STRIPE_SECRET_KEY is not set. */
export function getStripe(): Stripe {
  if (!_stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) {
      throw new Error('STRIPE_SECRET_KEY environment variable is required');
    }
    _stripe = new Stripe(key, {
      apiVersion: '2025-03-31.basil',
      typescript: true,
    });
  }
  return _stripe;
}
`,
    'utf8',
  );

  await writeFile(
    join(srcDir, 'webhook.ts'),
    `import { getStripe } from './index.js';

// IMPORTANT: Stripe webhook signature verification requires the raw request body.
// If using Next.js API routes, disable body parsing: export const config = { api: { bodyParser: false } };
// If using App Router route handlers, req.text() returns the raw body (works as-is).
export async function handleWebhook(req: Request): Promise<Response> {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return new Response('Webhook secret not configured', { status: 500 });
  }

  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return new Response('Missing stripe-signature header', { status: 400 });
  }

  const body = await req.text();

  let event;
  try {
    event = getStripe().webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err instanceof Error ? err.message : err);
    return new Response('Invalid webhook signature', { status: 400 });
  }

  switch (event.type) {
    case 'checkout.session.completed':
      // Handle successful checkout
      break;
    case 'invoice.paid':
      // Handle successful payment
      break;
    default:
      break;
  }

  return new Response('OK', { status: 200 });
}
`,
    'utf8',
  );

  // Update root package.json
  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.dependencies = {
    ...(pkg.dependencies ?? {}),
    stripe: TEMPLATE_VERSIONS.stripe,
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
