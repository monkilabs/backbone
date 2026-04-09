import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateDrizzle(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const drizzleDir = join(outDir, 'backend', 'drizzle');
  await mkdir(drizzleDir, { recursive: true });

  // Package
  await writeFile(
    join(drizzleDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/drizzle`,
        version: '0.1.0',
        private: true,
        scripts: {
          generate: 'drizzle-kit generate',
          migrate: 'drizzle-kit migrate',
          studio: 'drizzle-kit studio',
        },
        dependencies: {
          'drizzle-orm': '^0.39.0',
          postgres: '^3.4.0',
        },
        devDependencies: {
          'drizzle-kit': '^0.30.0',
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  // drizzle.config.ts
  await writeFile(
    join(drizzleDir, 'drizzle.config.ts'),
    `import { defineConfig } from 'drizzle-kit';

// DATABASE_URL is required when running drizzle-kit commands (generate, migrate, studio).
// Set it in your .env file: DATABASE_URL=postgresql://user:pass@localhost:5432/mydb
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL environment variable is required');

export default defineConfig({
  schema: './schema.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url,
  },
});
`,
    'utf8',
  );

  // schema.ts
  await writeFile(
    join(drizzleDir, 'schema.ts'),
    `import { randomUUID } from 'node:crypto';
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey().$defaultFn(() => randomUUID()),
  email: text('email').notNull().unique(),
  name: text('name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
`,
    'utf8',
  );

  // Nx project.json
  if (options.monorepo === 'nx') {
    await writeFile(
      join(drizzleDir, 'project.json'),
      JSON.stringify(
        {
          name: `${projectName}-drizzle`,
          $schema: '../../node_modules/nx/schemas/project-schema.json',
          projectType: 'library',
          sourceRoot: 'backend/drizzle',
          targets: {
            generate: {
              executor: 'nx:run-commands',
              options: {
                command: 'drizzle-kit generate',
                cwd: 'backend/drizzle',
              },
            },
            migrate: {
              executor: 'nx:run-commands',
              options: {
                command: 'drizzle-kit migrate',
                cwd: 'backend/drizzle',
              },
            },
            studio: {
              executor: 'nx:run-commands',
              options: {
                command: 'drizzle-kit studio',
                cwd: 'backend/drizzle',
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

  // Update root package.json
  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.dependencies = {
    ...(pkg.dependencies ?? {}),
    'drizzle-orm': '^0.39.0',
  };
  pkg.devDependencies = {
    ...(pkg.devDependencies ?? {}),
    'drizzle-kit': '^0.30.0',
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
