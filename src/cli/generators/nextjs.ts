import { mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'apps',
  'web',
);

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
 * or layout CSS are added.
 */
export async function generateNextjsApp(
  projectName: string,
  outDir: string,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `[Next.js] web template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'apps', 'web');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);
}
