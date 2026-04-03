import { mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'apps',
  'mobile',
);

/**
 * Replaces `{{projectName}}`, `{{scope}}`, and `{{appId}}` placeholders in a string.
 */
function interpolate(content: string, projectName: string): string {
  // Derive a valid Java package / iOS bundle identifier from the project name.
  // Android/iOS require segments that match [a-zA-Z][a-zA-Z0-9_]*, so strip hyphens.
  const safeId = projectName.replaceAll('-', '').replaceAll('_', '');
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`)
    .replaceAll('{{appId}}', `com.${safeId}.app`);
}

/**
 * Recursively copies a directory tree into `dest`, interpolating tokens in all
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
      // Strip the `.tpl` suffix used to prevent the root tsconfig from
      // accidentally compiling template source files.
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
 * Generates an Ionic + Capacitor mobile app at `outDir/apps/mobile/` by
 * copying `src/cli/templates/apps/mobile/` and interpolating tokens.
 *
 * Token substitutions applied to all file contents:
 *   - `{{projectName}}` → `projectName`
 *   - `{{scope}}`       → `@<projectName>`
 */
export async function generateIonicApp(
  projectName: string,
  outDir: string,
): Promise<void> {
  const mobileTemplateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!mobileTemplateStat?.isDirectory()) {
    throw new Error(
      `[Ionic] mobile template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'apps', 'mobile');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);
}
