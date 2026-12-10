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
 * The `<!-- >>> name -->` … `<!-- <<< name -->` blocks a docs template may
 * hold, and whether each applies to the scaffold. The env guide says what the
 * generated workflows do, and that differs between the Dokku seam and every
 * other host, and with the backend and the mobile app.
 */
function docBlocks(options: CliOptions): Record<string, boolean> {
  return {
    dokku: options.deployment === 'dokku',
    'other-host': options.deployment !== 'dokku',
    convex: options.backend === 'convex',
    mobile: options.mobile === 'ionic',
  };
}

/**
 * Keeps the blocks that apply and drops the rest, marker lines either way. A
 * block inside a dropped one goes with it. An unknown or unclosed marker
 * throws: left in, it would ship text meant for another stack.
 */
export function selectDocBlocks(content: string, options: CliOptions, file = 'docs template'): string {
  const applies = docBlocks(options);
  const out: string[] = [];
  const open: string[] = [];
  let dropped = 0;
  for (const line of content.split('\n')) {
    const marker = line.match(/^<!-- (>>>|<<<) ([\w-]+) -->$/);
    if (!marker) {
      if (dropped === 0) out.push(line);
      continue;
    }
    const [, edge, name] = marker;
    if (!Object.hasOwn(applies, name)) throw new Error(`[docs] ${file}: unknown block "${name}"`);
    if (edge === '>>>') {
      open.push(name);
      if (dropped > 0 || !applies[name]) dropped++;
    } else {
      if (open.pop() !== name) throw new Error(`[docs] ${file}: "<<< ${name}" closes no open block`);
      if (dropped > 0) dropped--;
    }
  }
  if (open.length > 0) throw new Error(`[docs] ${file}: unclosed block "${open.at(-1)}"`);
  return out.join('\n');
}

/**
 * Docs scaffold for the Nx + Next.js path: HLD/LLD skeletons, the env-vars
 * guide, and — for the fullstack preset — the architecture ADR describing the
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
    await writeFile(join(docsDir, file), interpolate(selectDocBlocks(content, options, file), projectName), 'utf8');
  }

  if (options.preset === 'fullstack') {
    const archDir = join(docsDir, 'architecture');
    await mkdir(archDir, { recursive: true });
    for (const file of ['README.md', 'adr-0001-shared-nx-libraries.md']) {
      const content = await readFile(join(DOCS_TEMPLATE_DIR, 'architecture', file), 'utf8');
      await writeFile(join(archDir, file), interpolate(content, projectName), 'utf8');
    }
  }
}
