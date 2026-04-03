import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'packages',
  'email',
);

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
        // Binary file — copy as-is without interpolation
        await writeFile(destPath, buf);
      } else {
        const raw = buf.toString('utf8');
        await writeFile(destPath, interpolate(raw, projectName), 'utf8');
      }
    }
  }
}

/**
 * Generate the Email library package under `outDir/packages/email/`.
 *
 * Copies templates from `templates/packages/email/`, replacing
 * `{{projectName}}` and `{{scope}}` tokens in all file contents.
 */
export async function generateEmailLib(
  projectName: string,
  outDir: string,
): Promise<void> {
  const dest = join(outDir, 'packages', 'email');
  await copyInterpolated(TEMPLATE_DIR, dest, projectName);
}
