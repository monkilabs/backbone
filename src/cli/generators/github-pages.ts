import { cp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'static-export',
);

/** What only a server can use: the proxy with its nonces, the headers, and the check on a deployed server's headers. */
const SERVER_ONLY = [
  'apps/web/src/proxy.ts',
  'apps/web/src/security-headers.ts',
  'apps/web/src/__tests__/proxy.test.ts',
  'apps/web/src/__tests__/security-headers.test.ts',
  // The root layout has no language to put on <html>: each group has its own.
  'apps/web/src/app/layout.tsx',
  'apps/web/src/app/AuthNav.tsx',
  'scripts/verify-security-headers.mjs',
];

/** Replaces exactly one occurrence of `find`, or fails naming the template that drifted. */
async function rewrite(path: string, find: string, replacement: string): Promise<void> {
  const content = await readFile(path, 'utf8').catch((err: unknown) => {
    throw new Error(`[GitHub Pages] ${path} is missing; the generator that writes it must run first (${String(err)})`);
  });
  if (content.split(find).length !== 2) {
    throw new Error(`[GitHub Pages] ${path}: expected exactly one ${JSON.stringify(find)} to rewrite`);
  }
  await writeFile(path, content.replace(find, () => replacement), 'utf8');
}

async function interpolateTree(dir: string, projectName: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await interpolateTree(path, projectName);
    else {
      const content = await readFile(path, 'utf8');
      if (content.includes('{{projectName}}')) await writeFile(path, content.replaceAll('{{projectName}}', projectName), 'utf8');
    }
  }
}

/**
 * Turns the Next.js app into a static export, for a host that hands out files
 * and runs no code (create.ts allows it on Nx + Next.js without a backend).
 * Runs after the framework, language and test generators, whose files it
 * changes; the workflow that publishes it is the GitHub Actions generator's.
 */
export async function generateGithubPages(projectName: string, outDir: string, options: CliOptions): Promise<void> {
  if (!(await stat(TEMPLATE_DIR).catch(() => null))?.isDirectory()) {
    throw new Error(`[GitHub Pages] template directory not found: ${TEMPLATE_DIR}`);
  }
  for (const path of SERVER_ONLY) await rm(join(outDir, path), { force: true });

  await cp(join(TEMPLATE_DIR, 'web'), join(outDir, 'apps', 'web'), { recursive: true });
  await cp(join(TEMPLATE_DIR, 'scripts'), join(outDir, 'scripts'), { recursive: true });
  await interpolateTree(join(outDir, 'apps', 'web', 'src', 'app'), projectName);

  // No proxy can rewrite an address without a language to one with it.
  await rewrite(join(outDir, 'apps/web/src/i18n/routing.ts'), "localePrefix: 'as-needed'", "localePrefix: 'always'");
  for (const path of ['apps/web/src/lib/zod.ts', 'apps/web/src/__tests__/zod.test.ts']) {
    await rewrite(join(outDir, path), 'src/security-headers.ts', 'src/app/[locale]/layout.tsx');
  }

  const projectPath = join(outDir, 'apps/web/project.json');
  const project = JSON.parse(await readFile(projectPath, 'utf8')) as { targets: { build: { outputs: string[] } } };
  project.targets.build.outputs.push('{projectRoot}/out');
  await writeFile(projectPath, JSON.stringify(project, null, 2) + '\n', 'utf8');

  const pkgPath = join(outDir, 'package.json');
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
  delete pkg.scripts?.['verify:security-headers'];
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  if (options.testing === 'playwright') {
    await rewrite(
      join(outDir, 'apps/web-e2e/playwright.config.ts'),
      "'npx next start --port=4200'",
      "'node ../../scripts/serve-static.mjs out 4200'",
    );
  }
}
