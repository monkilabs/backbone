import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateStrapi(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const strapiDir = join(outDir, 'backend', 'strapi');
  const configDir = join(strapiDir, 'config');

  await mkdir(configDir, { recursive: true });

  await writeFile(
    join(strapiDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/strapi`,
        version: '0.1.0',
        private: true,
        scripts: {
          develop: 'strapi develop',
          start: 'strapi start',
          build: 'strapi build',
        },
        dependencies: {
          '@strapi/strapi': '^5.0.0',
          '@strapi/plugin-users-permissions': '^5.0.0',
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
    join(configDir, 'database.ts'),
    `interface StrapiEnv {
  (key: string, fallback?: unknown): unknown;
  int(key: string, fallback?: number): number;
  bool(key: string, fallback?: boolean): boolean;
}

export default ({ env }: { env: StrapiEnv }) => ({
  connection: {
    client: 'postgres',
    connection: {
      host: env('DATABASE_HOST', '127.0.0.1'),
      port: env.int('DATABASE_PORT', 5432),
      database: env('DATABASE_NAME', '${projectName.replaceAll('-', '_')}'),
      user: env('DATABASE_USERNAME', 'postgres'),
      password: env('DATABASE_PASSWORD', ''),
      ssl: env.bool('DATABASE_SSL', false),
    },
    acquireConnectionTimeout: env.int('DATABASE_CONNECTION_TIMEOUT', 60000),
  },
});
`,
    'utf8',
  );

  if (options.monorepo === 'nx') {
    await writeFile(
      join(strapiDir, 'project.json'),
      JSON.stringify(
      {
        name: `${projectName}-strapi`,
        $schema: '../../node_modules/nx/schemas/project-schema.json',
        projectType: 'application',
        sourceRoot: 'backend/strapi',
        targets: {
          develop: {
            executor: 'nx:run-commands',
            options: {
              command: 'strapi develop',
              cwd: 'backend/strapi',
            },
          },
          build: {
            executor: 'nx:run-commands',
            options: {
              command: 'strapi build',
              cwd: 'backend/strapi',
            },
          },
          start: {
            executor: 'nx:run-commands',
            options: {
              command: 'strapi start',
              cwd: 'backend/strapi',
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
