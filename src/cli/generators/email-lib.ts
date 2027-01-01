import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATE_VERSIONS } from '../versions.js';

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
 * `{{projectName}}` and `{{scope}}` tokens in all file contents, and gives the
 * root `package.json` what they need: the layout's package, and the script
 * that writes every email to a file.
 */
export async function generateEmailLib(
  projectName: string,
  outDir: string,
): Promise<void> {
  const dest = join(outDir, 'packages', 'email');
  await copyInterpolated(TEMPLATE_DIR, dest, projectName);

  const pkgPath = join(outDir, 'package.json');
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.scripts = { ...pkg.scripts, 'emails:preview': 'tsx packages/email/preview.ts' };
  pkg.dependencies = { ...pkg.dependencies, '@monkilabs/email-kit': TEMPLATE_VERSIONS.emailKit };
  // The Nx workspace has it already; a Turborepo one does not.
  pkg.devDependencies = { tsx: TEMPLATE_VERSIONS.tsx, ...pkg.devDependencies };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
