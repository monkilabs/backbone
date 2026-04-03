import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateVercel(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const outputDirectory =
    options.framework === 'astro' ? 'apps/web/dist' : 'apps/web/.next';
  const buildCommand =
    options.monorepo === 'nx'
      ? 'npx nx build web'
      : 'npx turbo build --filter=web';

  const config: Record<string, unknown> = {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    buildCommand,
    outputDirectory,
    framework: options.framework === 'astro' ? 'astro' : 'nextjs',
    installCommand: 'npm install',
  };

  if (options.monorepo === 'turborepo') {
    config['ignoreCommand'] = 'npx turbo-ignore';
  }

  await writeFile(
    join(outDir, 'vercel.json'),
    JSON.stringify(config, null, 2) + '\n',
    'utf8',
  );
}
