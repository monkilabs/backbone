import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

const SANITY_PROJECT_ID_PLACEHOLDER = 'your-project-id';

export async function generateSanity(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const sanityDir = join(outDir, 'backend', 'sanity');

  await mkdir(sanityDir, { recursive: true });

  await writeFile(
    join(sanityDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/sanity`,
        version: '0.1.0',
        private: true,
        scripts: {
          dev: 'sanity dev',
          build: 'sanity build',
          deploy: 'sanity deploy',
        },
        dependencies: {
          sanity: '^3.0.0',
          '@sanity/vision': '^3.0.0',
        },
        devDependencies: {
          typescript: '^5.0.0',
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(sanityDir, 'sanity.config.ts'),
    `import { defineConfig } from 'sanity';
import { structureTool } from 'sanity/structure';
import { visionTool } from '@sanity/vision';

export default defineConfig({
  name: '${projectName}',
  title: '${projectName}',

  // TODO: Replace with your project ID and dataset from https://www.sanity.io/manage
  projectId: '${SANITY_PROJECT_ID_PLACEHOLDER}',
  dataset: 'production',

  plugins: [structureTool(), visionTool()],

  schema: {
    types: [],
  },
});
`,
    'utf8',
  );

  await writeFile(
    join(sanityDir, 'sanity.cli.ts'),
    `import { defineCliConfig } from 'sanity/cli';

export default defineCliConfig({
  api: {
    // TODO: Replace with your project ID from https://www.sanity.io/manage
    projectId: '${SANITY_PROJECT_ID_PLACEHOLDER}',
    dataset: 'production',
  },
});
`,
    'utf8',
  );

  if (options.monorepo === 'nx') {
    await writeFile(
      join(sanityDir, 'project.json'),
      JSON.stringify(
      {
        name: `${projectName}-sanity`,
        $schema: '../../node_modules/nx/schemas/project-schema.json',
        projectType: 'application',
        sourceRoot: 'backend/sanity',
        targets: {
          dev: {
            executor: 'nx:run-commands',
            options: {
              command: 'sanity dev',
              cwd: 'backend/sanity',
            },
          },
          build: {
            executor: 'nx:run-commands',
            options: {
              command: 'sanity build',
              cwd: 'backend/sanity',
            },
          },
          deploy: {
            executor: 'nx:run-commands',
            options: {
              command: 'sanity deploy',
              cwd: 'backend/sanity',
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
