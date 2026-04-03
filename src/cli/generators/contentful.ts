import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateContentful(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const contentfulDir = join(outDir, 'backend', 'contentful');
  const scriptsDir = join(contentfulDir, 'scripts');

  await mkdir(contentfulDir, { recursive: true });
  await mkdir(scriptsDir, { recursive: true });

  await writeFile(
    join(scriptsDir, 'generate-types.mjs'),
    `// This script runs \`npx cf-content-types-generator\` to generate TypeScript
// types from your Contentful content model. Run manually:
//   node scripts/generate-types.mjs
// Requires: CONTENTFUL_SPACE_ID and CONTENTFUL_MANAGEMENT_TOKEN env vars.
import { execFileSync } from 'node:child_process';
const spaceId = process.env.CONTENTFUL_SPACE_ID;
const token = process.env.CONTENTFUL_MANAGEMENT_TOKEN;
if (!spaceId || !token) {
  console.error('Set CONTENTFUL_SPACE_ID and CONTENTFUL_MANAGEMENT_TOKEN env vars');
  process.exit(1);
}
execFileSync('npx', ['cf-content-types-generator', '--spaceId', spaceId, '--token', token, '-o', 'src/types'], { stdio: 'inherit' });
`,
    'utf8',
  );

  await writeFile(
    join(contentfulDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/contentful`,
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: {
          'generate-types': 'node scripts/generate-types.mjs',
        },
        dependencies: {
          contentful: '^11.0.0',
          '@contentful/rich-text-html-renderer': '^16.0.0',
        },
        devDependencies: {
          'cf-content-types-generator': '^2.0.0',
          typescript: '^5.0.0',
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(contentfulDir, 'client.ts'),
    options.framework === 'astro'
      ? `import { createClient, type ContentfulClientApi } from 'contentful';

const GLOBAL_KEY = Symbol.for('contentful-client');

export function getContentfulClient(): ContentfulClientApi<undefined> {
  const cached = (globalThis as Record<symbol, unknown>)[GLOBAL_KEY] as ContentfulClientApi<undefined> | undefined;
  if (cached) return cached;
  // Astro convention: PUBLIC_ prefix exposes vars to the client bundle.
  // Contentful delivery API tokens are read-only and safe for client exposure.
  const spaceId = import.meta.env.PUBLIC_CONTENTFUL_SPACE_ID;
  const accessToken = import.meta.env.PUBLIC_CONTENTFUL_ACCESS_TOKEN;
  if (!spaceId) throw new Error('Missing PUBLIC_CONTENTFUL_SPACE_ID environment variable');
  if (!accessToken) throw new Error('Missing PUBLIC_CONTENTFUL_ACCESS_TOKEN environment variable');
  const client = createClient({ space: spaceId, accessToken });
  (globalThis as Record<symbol, unknown>)[GLOBAL_KEY] = client;
  return client;
}
`
      : `import { createClient, type ContentfulClientApi } from 'contentful';

const GLOBAL_KEY = Symbol.for('contentful-client');

export function getContentfulClient(): ContentfulClientApi<undefined> {
  const cached = (globalThis as Record<symbol, unknown>)[GLOBAL_KEY] as ContentfulClientApi<undefined> | undefined;
  if (cached) return cached;
  const spaceId = process.env.CONTENTFUL_SPACE_ID;
  const accessToken = process.env.CONTENTFUL_ACCESS_TOKEN;
  if (!spaceId) throw new Error('Missing CONTENTFUL_SPACE_ID environment variable');
  if (!accessToken) throw new Error('Missing CONTENTFUL_ACCESS_TOKEN environment variable');
  const client = createClient({ space: spaceId, accessToken });
  (globalThis as Record<symbol, unknown>)[GLOBAL_KEY] = client;
  return client;
}
`,
    'utf8',
  );

  const srcDir = join(contentfulDir, 'src', 'types');
  await mkdir(srcDir, { recursive: true });

  await writeFile(
    join(srcDir, '.gitkeep'),
    '',
    'utf8',
  );

  if (options.monorepo === 'nx') {
    await writeFile(
      join(contentfulDir, 'project.json'),
      JSON.stringify(
        {
          name: `${projectName}-contentful`,
          $schema: '../../node_modules/nx/schemas/project-schema.json',
          projectType: 'library',
          sourceRoot: 'backend/contentful',
          targets: {
            'generate-types': {
              executor: 'nx:run-commands',
              options: {
                command: 'node scripts/generate-types.mjs',
                cwd: 'backend/contentful',
              },
            },
          },
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
  }
}
