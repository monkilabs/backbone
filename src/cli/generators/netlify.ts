import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';
import { TEMPLATE_NODE_MAJOR } from '../versions.js';

export async function generateNetlify(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const publish =
    options.framework === 'astro' ? 'apps/web/dist' : 'apps/web/.next';
  const command =
    options.monorepo === 'nx' ? 'npx nx build web' : 'npx turbo build --filter=web';

  const toml = options.framework === 'nextjs'
    ? `[build]
  command = "${command}"
  publish = "${publish}"

[build.environment]
  NODE_VERSION = "${TEMPLATE_NODE_MAJOR}"

[[plugins]]
  package = "@netlify/plugin-nextjs"
`
    : `[build]
  command = "${command}"
  publish = "${publish}"

[build.environment]
  NODE_VERSION = "${TEMPLATE_NODE_MAJOR}"

# Netlify Functions (if needed)
[functions]
  directory = "netlify/functions"
`;

  await writeFile(join(outDir, 'netlify.toml'), toml, 'utf8');
}
