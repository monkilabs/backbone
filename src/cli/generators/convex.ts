import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'backend',
  'convex',
);

const CONVEX_SHIM = `// Auto-generated — do not edit
export { ConvexProvider, useConvex, useQuery, useMutation } from 'convex/react';
`;

function interpolate(content: string, projectName: string): string {
  return content.replaceAll('{{projectName}}', projectName);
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
      const resolvedDest = destPath.endsWith('.tpl')
        ? destPath.slice(0, -4)
        : destPath;
      const raw = await readFile(srcPath, 'utf8');
      await writeFile(resolvedDest, interpolate(raw, projectName), 'utf8');
    }
  }
}

/**
 * Generates a Convex backend at `outDir/convex/` and injects the Convex
 * client shim into `outDir/apps/web/src/lib/backend.ts`.
 *
 * Also adds `convex` to `outDir/apps/web/package.json` dependencies.
 */
export async function generateConvex(
  projectName: string,
  outDir: string,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `Convex backend template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'convex');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);

  const libDir = join(outDir, 'apps', 'web', 'src', 'lib');
  await mkdir(libDir, { recursive: true });
  await writeFile(join(libDir, 'backend.ts'), CONVEX_SHIM, 'utf8');

  const pkgPath = join(outDir, 'apps', 'web', 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.dependencies = { ...pkg.dependencies, convex: 'latest' };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
