import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';

const TEMPLATES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
);

/**
 * The tinybear-derived shared-library layer, scaffolded for the monkilabs
 * preset. `ui`, `email`, and `llm` are handled by their own generators.
 */
const SHARED_PACKAGES = ['platform', 'i18n', 'util', 'api', 'domain', 'features'];

function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

async function copyInterpolated(
  src: string,
  dest: string,
  projectName: string,
): Promise<void> {
  await mkdir(dest, { recursive: true });

  const entries = await readdir(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);

    if (entry.isDirectory()) {
      await copyInterpolated(srcPath, destPath, projectName);
    } else {
      // Read as buffer first to detect binary files (images, fonts, etc.)
      const buf = await readFile(srcPath);
      if (buf.includes(0)) {
        await writeFile(destPath, buf);
      } else {
        await writeFile(destPath, interpolate(buf.toString('utf8'), projectName), 'utf8');
      }
    }
  }
}

/**
 * Adds the shared-lib path aliases to the workspace tsconfig.base.json so the
 * app builds (and editors) resolve `@<project>/features` and friends from
 * source. `@llm`/`@email` aliases are only added when those packages were
 * selected.
 */
async function patchTsconfigPaths(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const tsconfigPath = join(outDir, 'tsconfig.base.json');
  const tsconfig = JSON.parse(await readFile(tsconfigPath, 'utf8')) as {
    compilerOptions?: { paths?: Record<string, string[]> };
  };
  tsconfig.compilerOptions = tsconfig.compilerOptions ?? {};
  const paths = tsconfig.compilerOptions.paths ?? {};

  for (const pkg of SHARED_PACKAGES) {
    paths[`@${projectName}/${pkg}`] = [`packages/${pkg}/src/index.ts`];
  }
  if (options.packages.llmLib) {
    paths['@llm'] = paths['@llm'] ?? ['packages/llm/src/index.ts'];
    paths['@llm/*'] = paths['@llm/*'] ?? ['packages/llm/src/*'];
  }
  if (options.packages.emailLib) {
    paths['@email'] = paths['@email'] ?? ['packages/email/src/index.ts'];
    paths['@email/*'] = paths['@email/*'] ?? ['packages/email/src/*'];
  }

  tsconfig.compilerOptions.paths = paths;
  await writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 2) + '\n', 'utf8');
}

/**
 * Scaffolds the layered shared-library architecture (monkilabs preset):
 *
 * - `packages/{platform,i18n,util,api,domain,features}` with scope/type tags
 * - web overlay: root layout + adapter providers, auth pages become thin
 *   shells over `@<project>/features` screens (replaces the standalone pages
 *   and `lib/auth-actions.ts` — `useAuth` lives in the features package)
 * - mobile overlay (when Ionic is selected): the same SignInScreen rendered
 *   inside Ionic chrome with react-router/catalog adapters
 * - tsconfig.base.json path aliases for all shared libs
 *
 * Preconditions (validated in create.ts): nx + nextjs + convex + uiLib, and
 * the web app, packages, and convex backend already generated.
 */
export async function generateSharedLibs(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const packagesTemplateDir = join(TEMPLATES_ROOT, 'packages');
  const presetTemplateDir = join(TEMPLATES_ROOT, 'preset');

  for (const dir of [packagesTemplateDir, presetTemplateDir]) {
    const s = await stat(dir).catch(() => null);
    if (!s?.isDirectory()) {
      throw new Error(`[shared-libs] template directory not found: ${dir}`);
    }
  }

  for (const pkg of SHARED_PACKAGES) {
    await copyInterpolated(
      join(packagesTemplateDir, pkg),
      join(outDir, 'packages', pkg),
      projectName,
    );
  }

  await copyInterpolated(join(presetTemplateDir, 'web'), join(outDir, 'apps', 'web'), projectName);
  // useAuth moved into @<project>/features — drop the standalone copy the
  // convex generator wrote (the overlaid pages no longer import it).
  await rm(join(outDir, 'apps', 'web', 'src', 'lib', 'auth-actions.ts'), { force: true });

  if (options.mobile === 'ionic') {
    await copyInterpolated(
      join(presetTemplateDir, 'mobile'),
      join(outDir, 'apps', 'mobile'),
      projectName,
    );
  }

  await patchTsconfigPaths(projectName, outDir, options);
}
