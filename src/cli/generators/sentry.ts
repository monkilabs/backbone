import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateSentry(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const configDir = join(outDir, 'apps', 'web');

  if (options.framework === 'nextjs') {
    await writeFile(
      join(configDir, 'sentry.client.config.ts'),
      `import * as Sentry from '@sentry/nextjs';

// Required env vars:
// - NEXT_PUBLIC_SENTRY_DSN: Your Sentry project DSN (safe for client-side exposure)
// Do NOT commit actual DSN values — use .env.local
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1, // Adjust sample rate for production (0.0 to 1.0)
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
});
`,
      'utf8',
    );

    await writeFile(
      join(configDir, 'sentry.server.config.ts'),
      `import * as Sentry from '@sentry/nextjs';

// Required env var: SENTRY_DSN (server-side only, do NOT prefix with NEXT_PUBLIC_)
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 0.1, // Adjust sample rate for production (0.0 to 1.0)
});
`,
      'utf8',
    );
  } else {
    await writeFile(
      join(configDir, 'sentry.client.config.ts'),
      `import * as Sentry from '@sentry/astro';

// Required env var: PUBLIC_SENTRY_DSN (Astro public env var prefix)
// Do NOT commit actual DSN values — use .env
Sentry.init({
  dsn: import.meta.env.PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1, // Adjust sample rate for production (0.0 to 1.0)
});
`,
      'utf8',
    );
  }

  // Update root package.json
  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  const sentryPkg = options.framework === 'nextjs' ? '@sentry/nextjs' : '@sentry/astro';
  pkg.dependencies = {
    ...(pkg.dependencies ?? {}),
    [sentryPkg]: '^9.0.0',
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
