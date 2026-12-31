import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';
import { TEMPLATE_VERSIONS } from '../versions.js';

const EMPTY_STUBS = ['apps', 'packages', 'backend'];

export async function generateTurborepo(
  projectName: string,
  outDir: string,
  _options?: CliOptions,
): Promise<void> {
  await mkdir(outDir, { recursive: true });

  // turbo.json
  await writeFile(
    join(outDir, 'turbo.json'),
    JSON.stringify(
      {
        $schema: 'https://turbo.build/schema.json',
        globalDependencies: ['**/.env.*local'],
        tasks: {
          build: {
            dependsOn: ['^build'],
            outputs: ['.next/**', '!.next/cache/**', 'dist/**'],
          },
          lint: {
            dependsOn: ['^build'],
          },
          test: {
            dependsOn: ['^build'],
          },
          dev: {
            cache: false,
            persistent: true,
          },
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  // root package.json
  await writeFile(
    join(outDir, 'package.json'),
    JSON.stringify(
      {
        name: projectName,
        version: '0.0.0',
        private: true,
        workspaces: ['apps/*', 'packages/*', 'backend/*'],
        scripts: {
          build: 'turbo build',
          dev: 'turbo dev',
          lint: 'turbo lint',
          test: 'turbo test',
        },
        devDependencies: {
          turbo: TEMPLATE_VERSIONS.turbo,
          typescript: TEMPLATE_VERSIONS.typescript,
          vitest: TEMPLATE_VERSIONS.vitest,
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  // tsconfig.base.json
  await writeFile(
    join(outDir, 'tsconfig.base.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          strict: true,
          esModuleInterop: true,
          skipLibCheck: true,
          forceConsistentCasingInFileNames: true,
          resolveJsonModule: true,
          isolatedModules: true,
          declaration: true,
          declarationMap: true,
          sourceMap: true,
        },
        exclude: ['node_modules'],
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  // .gitignore
  await writeFile(
    join(outDir, '.gitignore'),
    [
      'node_modules/',
      '.turbo/',
      'dist/',
      '.next/',
      '.env*.local',
      '.vercel',
      '.convex/',
      'tmp/',
      '',
    ].join('\n'),
    'utf8',
  );

  // Create empty stub directories
  for (const stub of EMPTY_STUBS) {
    const dir = join(outDir, stub);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '.gitkeep'), '', 'utf8');
  }
}
