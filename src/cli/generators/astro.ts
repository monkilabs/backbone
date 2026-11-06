import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';
import { TEMPLATE_VERSIONS } from '../versions.js';

export async function generateAstroApp(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const webDir = join(outDir, 'apps', 'web');
  const srcDir = join(webDir, 'src', 'pages');

  await mkdir(srcDir, { recursive: true });

  await writeFile(
    join(webDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/web`,
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: {
          dev: 'astro dev',
          build: 'astro build',
          preview: 'astro preview',
          // tsc can't read .astro files; astro check type-checks them and the TS.
          typecheck: 'astro check',
        },
        dependencies: {
          astro: TEMPLATE_VERSIONS.astro,
          '@astrojs/node': TEMPLATE_VERSIONS.astrojsNode,
        },
        devDependencies: {
          typescript: TEMPLATE_VERSIONS.typescript,
          '@astrojs/check': TEMPLATE_VERSIONS.astrojsCheck,
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(webDir, 'astro.config.mjs'),
    `import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

export default defineConfig({
  // Default: SSR with Node.js adapter. Change to output: 'static' for a static site.
  output: 'server',
  adapter: node({ mode: 'standalone' }),
});
`,
    'utf8',
  );

  await writeFile(
    join(webDir, 'tsconfig.json'),
    JSON.stringify(
      {
        extends: '../../tsconfig.base.json',
        include: ['src'],
        exclude: ['dist', 'node_modules'],
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(srcDir, 'index.astro'),
    `---
const title = '${projectName}';
---

<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{title}</title>
  </head>
  <body>
    <h1>Welcome to {title}</h1>
  </body>
</html>
`,
    'utf8',
  );

  if (options.monorepo === 'nx') {
    await writeFile(
      join(webDir, 'project.json'),
      JSON.stringify(
        {
          name: `${projectName}-web`,
          $schema: '../../node_modules/nx/schemas/project-schema.json',
          projectType: 'application',
          sourceRoot: 'apps/web/src',
          targets: {
            build: {
              executor: 'nx:run-commands',
              options: {
                command: 'astro build',
                cwd: 'apps/web',
              },
            },
            serve: {
              executor: 'nx:run-commands',
              options: {
                command: 'astro dev',
                cwd: 'apps/web',
              },
            },
            // CI runs `nx affected -t typecheck`; a project without the target
            // is skipped silently.
            typecheck: {
              executor: 'nx:run-commands',
              options: {
                command: 'astro check',
                cwd: 'apps/web',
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
