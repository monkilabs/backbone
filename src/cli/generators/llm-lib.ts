import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'packages',
  'llm',
);

const SCOPE = '@monkilabs';

function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', SCOPE);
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
      const raw = await readFile(srcPath, 'utf8');
      await writeFile(destPath, interpolate(raw, projectName), 'utf8');
    }
  }
}

/**
 * Generate the LLM library package under `outDir/packages/llm/`.
 *
 * Copies templates from `src/cli/templates/packages/llm/`, replacing
 * `{{projectName}}` and `{{scope}}` tokens in all file contents.
 * The output `package.json` will use the scoped name
 * `@monkilabs/<projectName>-llm`.
 */
export async function generateLlmLib(
  projectName: string,
  outDir: string,
): Promise<void> {
  const dest = join(outDir, 'packages', 'llm');
  await copyInterpolated(TEMPLATE_DIR, dest, projectName);
}
