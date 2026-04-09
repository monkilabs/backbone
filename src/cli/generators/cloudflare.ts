import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateCloudflare(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const buildCommand =
    options.monorepo === 'nx'
      ? 'npx nx build web'
      : 'npx turbo build --filter=web';

  const toml = `name = "${projectName}"
compatibility_date = "2026-01-01"

[build]
  command = "${buildCommand}"
  cwd = "apps/web"

# Uncomment and configure for your deployment target:
# [site]
#   bucket = "./dist"

# [env.production]
#   vars = { NODE_ENV = "production" }
`;

  // Note: Wrangler configuration goes at project root, not in apps/web
  await writeFile(join(outDir, 'wrangler.toml'), toml, 'utf8');
}
