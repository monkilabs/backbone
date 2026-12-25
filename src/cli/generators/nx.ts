import { chmod, mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTH_BACKENDS, type CliOptions } from '../types.js';
import { TEMPLATE_VERSIONS } from '../versions.js';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'nx',
);

const EMPTY_STUBS = ['apps', 'packages', 'docs'];

/**
 * Templates shipped under an underscore name, and the dotfile each is written
 * as. `npm pack` leaves `.npmrc` out of every package and reads a nested
 * `.gitignore` as ignore rules, so neither would reach a project scaffolded
 * from the published package. src/__tests__/package-files.test.ts fails on
 * any template file the package lacks.
 */
const DOTFILE_ALIASES = new Map([
  ['_gitignore', '.gitignore'],
  ['_npmrc', '.npmrc'],
]);

/**
 * Interpolates `{{projectName}}` placeholders in a string.
 */
function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

/**
 * Recursively copy a directory tree, interpolating `{{projectName}}` in all
 * text file contents.
 */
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
      const alias = DOTFILE_ALIASES.get(entry.name);
      const finalDest = alias ? join(dest, alias) : destPath;
      // Read as buffer first to detect binary files (images, fonts, etc.)
      const buf = await readFile(srcPath);
      if (buf.includes(0)) {
        // Binary file — copy as-is without interpolation
        await writeFile(finalDest, buf);
      } else {
        const raw = buf.toString('utf8');
        await writeFile(finalDest, interpolate(raw, projectName), 'utf8');
      }
    }
  }
}

/**
 * Generate a new Nx workspace at `outDir` for the given `projectName`.
 *
 */
export async function generateNxWorkspace(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await mkdir(outDir, { recursive: true });

  // Check templates directory exists before attempting to copy
  let templateExists = false;
  try {
    const s = await stat(TEMPLATE_DIR);
    templateExists = s.isDirectory();
  } catch {
    // template dir absent — skip file copy, stubs still created below
  }

  if (templateExists) {
    await copyInterpolated(TEMPLATE_DIR, outDir, projectName);
    // copyInterpolated writes plain files — restore the exec bit on scripts
    // ("prepare" points core.hooksPath at .githooks, and git skips a hook
    // that is not executable).
    await chmod(join(outDir, '.githooks', 'pre-commit'), 0o755).catch(() => undefined);
    await chmod(join(outDir, '.githooks', 'pre-push'), 0o755).catch(() => undefined);
    await chmod(join(outDir, '.githooks', 'prepare-commit-msg'), 0o755).catch(() => undefined);
    await chmod(join(outDir, 'scripts', 'sync-env-local.sh'), 0o755).catch(() => undefined);
  }

  // Ensure required empty stub directories always exist
  for (const stub of EMPTY_STUBS) {
    await mkdir(join(outDir, stub), { recursive: true });
  }

  // Post-process package.json to remove deps not needed for this configuration
  const pkgPath = join(outDir, 'package.json');
  let pkgRaw: string;
  try {
    pkgRaw = await readFile(pkgPath, 'utf8');
  } catch {
    // Template didn't include package.json — generate a minimal one
    const minimalPkg = {
      name: projectName,
      version: '0.0.1',
      private: true,
      dependencies: {} as Record<string, string>,
      devDependencies: { nx: TEMPLATE_VERSIONS.nx } as Record<string, string>,
    };
    await writeFile(pkgPath, JSON.stringify(minimalPkg, null, 2) + '\n', 'utf8');
    pkgRaw = await readFile(pkgPath, 'utf8');
  }
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    overrides?: Record<string, unknown>;
    [key: string]: unknown;
  };
  const deps = pkg.dependencies ?? {};
  const devDeps = pkg.devDependencies ?? {};

  if (options.mobile === 'none') {
    delete deps['@ionic/react'];
    delete deps['@ionic/react-router'];
    delete deps['@capacitor/core'];
    delete deps['@capacitor/android'];
    delete deps['react-router'];
    delete deps['react-router-dom'];
    delete devDeps['@capacitor/cli'];
    // Only @capacitor/cli asks for tar 7; without it the override pins nothing.
    delete pkg.overrides?.['tar@7'];
  }

  if (!options.packages.emailLib) {
    delete deps['resend'];
  }

  if (options.payments === 'none') {
    delete deps['@stripe/stripe-js'];
    // convex/stripe.ts ships with every Convex backend and imports it.
    if (options.backend !== 'convex') delete deps['stripe'];
  }

  // Only the sign-in, sign-up and password pages use them.
  if (!AUTH_BACKENDS.has(options.backend)) {
    delete deps['react-hook-form'];
    delete deps['@hookform/resolvers'];
  }

  if (!options.packages.llmLib) {
    delete deps['langfuse'];
    delete deps['openai'];
  }

  if (options.framework === 'astro') {
    delete deps['next'];
    // Renders the legal texts of the Next.js app.
    delete deps['marked'];
    delete devDeps['@nx/next'];
    deps['astro'] = deps['astro'] ?? TEMPLATE_VERSIONS.astro;
    deps['@astrojs/node'] = deps['@astrojs/node'] ?? TEMPLATE_VERSIONS.astrojsNode;
    // The web app's typecheck target runs `astro check`, which otherwise stops
    // to ask whether to install this, and hangs a CI run.
    devDeps['@astrojs/check'] = devDeps['@astrojs/check'] ?? TEMPLATE_VERSIONS.astrojsCheck;
    // Astro is the one nx-workspace path that tests with Vitest (the Jest
    // configs ship only with the React templates) — see create.ts.
    devDeps['vitest'] = devDeps['vitest'] ?? TEMPLATE_VERSIONS.vitest;
    // Only remove React if nothing else needs it (mobile app or UI library)
    if (options.mobile === 'none' && !options.packages.uiLib) {
      delete deps['react'];
      delete deps['react-dom'];
      delete devDeps['@types/react'];
      delete devDeps['@types/react-dom'];
    }
  }

  if (Object.keys(deps).length > 0) {
    pkg.dependencies = deps;
  } else {
    delete pkg.dependencies;
  }
  if (Object.keys(devDeps).length > 0) {
    pkg.devDependencies = devDeps;
  } else {
    delete pkg.devDependencies;
  }

  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
