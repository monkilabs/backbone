import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';

const DOCS_TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'docs',
);

function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

/**
 * Docs scaffold for the Nx + Next.js path: HLD/LLD skeletons, the env-vars
 * guide, and — for the monkilabs preset — the architecture ADR describing the
 * shared-library layering (the ADR documents the preset's packages, so it is
 * skipped when they don't exist).
 */
export async function generateDocs(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const s = await stat(DOCS_TEMPLATE_DIR).catch(() => null);
  if (!s?.isDirectory()) {
    throw new Error(`[docs] template directory not found: ${DOCS_TEMPLATE_DIR}`);
  }

  const docsDir = join(outDir, 'docs');
  await mkdir(docsDir, { recursive: true });

  const baseFiles = ['README.md', 'HLD.md', 'LLD.md', 'env-vars-management.md'];
  for (const file of baseFiles) {
    const content = await readFile(join(DOCS_TEMPLATE_DIR, file), 'utf8');
    await writeFile(join(docsDir, file), interpolate(content, projectName), 'utf8');
  }

  if (options.preset === 'monkilabs') {
    const archDir = join(docsDir, 'architecture');
    await mkdir(archDir, { recursive: true });
    for (const file of ['README.md', 'adr-0001-shared-nx-libraries.md']) {
      const content = await readFile(join(DOCS_TEMPLATE_DIR, 'architecture', file), 'utf8');
      await writeFile(join(archDir, file), interpolate(content, projectName), 'utf8');
    }
  }
}
