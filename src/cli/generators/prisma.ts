import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generatePrisma(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const prismaDir = join(outDir, 'backend', 'prisma');

  await mkdir(prismaDir, { recursive: true });

  await writeFile(
    join(prismaDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/prisma`,
        version: '0.1.0',
        private: true,
        scripts: {
          generate: 'prisma generate',
          migrate: 'prisma migrate dev',
          studio: 'prisma studio',
        },
        dependencies: {
          '@prisma/client': '^6.0.0',
        },
        devDependencies: {
          prisma: '^6.0.0',
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(prismaDir, 'schema.prisma'),
    `// This is your Prisma schema file,
// learn more about it in the docs: https://pris.ly/d/prisma-schema

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model User {
  id        String   @id @default(cuid())
  email     String   @unique
  name      String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
`,
    'utf8',
  );

  if (options.monorepo === 'nx') {
    await writeFile(
      join(prismaDir, 'project.json'),
      JSON.stringify(
      {
        name: `${projectName}-prisma`,
        $schema: '../../node_modules/nx/schemas/project-schema.json',
        projectType: 'library',
        sourceRoot: 'backend/prisma',
        targets: {
          generate: {
            executor: 'nx:run-commands',
            options: {
              command: 'prisma generate',
              cwd: 'backend/prisma',
            },
          },
          migrate: {
            executor: 'nx:run-commands',
            options: {
              command: 'prisma migrate dev',
              cwd: 'backend/prisma',
            },
          },
          studio: {
            executor: 'nx:run-commands',
            options: {
              command: 'prisma studio',
              cwd: 'backend/prisma',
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

  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.dependencies = {
    ...(pkg.dependencies ?? {}),
    '@prisma/client': '^6.0.0',
  };
  pkg.devDependencies = {
    ...(pkg.devDependencies ?? {}),
    prisma: '^6.0.0',
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
