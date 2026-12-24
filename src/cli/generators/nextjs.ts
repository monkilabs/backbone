import { mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTH_BACKENDS, type CliOptions } from '../types.js';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'apps',
  'web',
);

/**
 * The home page's AuthNav for an app with no auth provider. It ships into
 * the generated app, so it speaks to that app's developer.
 */
const NO_AUTH_NAV = `/**
 * The home page's sign-in and sign-out links. This app has no auth provider,
 * so there is no session to read and no sign-in page to link to: it renders
 * nothing. Once you add auth, render its links here.
 */
export function AuthNav() {
  return null;
}
`;

/**
 * Replaces `{{projectName}}` and `{{scope}}` placeholders in a string.
 */
function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

/**
 * Recursively copies a directory tree into `dest`, interpolating tokens in all
 * text file contents. `.tpl` suffixes are stripped from destination filenames
 * so that template TypeScript/TSX files are not compiled by the root tsconfig.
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
      const resolvedDest = destPath.endsWith('.tpl')
        ? destPath.slice(0, -4)
        : destPath;
      // Read as buffer first to detect binary files (images, fonts, etc.)
      const buf = await readFile(srcPath);
      if (buf.includes(0)) {
        // Binary file — copy as-is without interpolation
        await writeFile(resolvedDest, buf);
      } else {
        const raw = buf.toString('utf8');
        await writeFile(resolvedDest, interpolate(raw, projectName), 'utf8');
      }
    }
  }
}

/**
 * Generates a Next.js web app at `outDir/apps/web/` by copying
 * `templates/apps/web/` and interpolating tokens.
 *
 * Token substitutions applied to all file contents:
 *   - `{{projectName}}` → `projectName`
 *   - `{{scope}}`       → `@<projectName>`
 *
 * The app has no package.json of its own — all dependencies (Next.js,
 * Tailwind, Jest) live in the workspace root package.json emitted by the
 * monorepo generator.
 *
 * Styling uses Tailwind's base reset only — no color values, design tokens,
 * or layout CSS are added. The legal pages are the exception: their long text
 * gets the heading sizes, list marks and spacing back that the reset takes.
 *
 * The home page renders `<AuthNav />` from `src/app/AuthNav.tsx`, and the
 * `(auth)` pages call `src/lib/auth-actions.ts`. A backend with auth
 * (`AUTH_BACKENDS`) writes both after this runs. Without one the auth pages
 * would have nothing to call, so they are left out, and AuthNav is written
 * here as an empty slot.
 */
export async function generateNextjsApp(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `[Next.js] web template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'apps', 'web');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);

  if (!AUTH_BACKENDS.has(options.backend)) {
    const appDir = join(destDir, 'src', 'app');
    await rm(join(appDir, '(auth)'), { recursive: true, force: true });
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, 'AuthNav.tsx'), NO_AUTH_NAV, 'utf8');
  }
}
