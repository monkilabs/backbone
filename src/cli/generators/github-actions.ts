import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  '.github',
  'workflows',
  'deploy.yml',
);

/**
 * Generate a GitHub Actions workflow at `outDir/.github/workflows/deploy.yml`.
 * Replaces `{{projectName}}` in the workflow template with the given project name.
 */
export async function generateGithubActions(
  projectName: string,
  outDir: string,
): Promise<void> {
  const raw = await readFile(TEMPLATE_PATH, 'utf8');
  const content = raw.replaceAll('{{projectName}}', projectName);

  const destDir = join(outDir, '.github', 'workflows');
  await mkdir(destDir, { recursive: true });
  await writeFile(join(destDir, 'deploy.yml'), content, 'utf8');
}
