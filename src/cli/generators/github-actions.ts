import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function buildWorkflow(projectName: string, backend: 'convex' | 'supabase'): string {
  const lines = [
    'name: Deploy',
    '',
    'on:',
    '  push:',
    '    branches:',
    '      - main',
    '',
    'jobs:',
    '  deploy:',
    `    name: Deploy ${projectName}`,
    '    runs-on: ubuntu-latest',
    '',
    '    steps:',
    '      - name: Checkout',
    '        uses: actions/checkout@v4',
    '',
    '      - name: Setup Node.js',
    '        uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    "          cache: 'npm'",
    '',
    '      - name: Install dependencies',
    '        run: npm ci',
  ];

  if (backend === 'convex') {
    lines.push(
      '',
      '      - name: Deploy Convex functions',
      '        run: npx convex deploy',
      '        env:',
      '          CONVEX_DEPLOY_KEY: ${{ secrets.CONVEX_DEPLOY_KEY }}',
    );
  }

  lines.push(
    '',
    '      - name: Trigger Coolify deployment',
    '        run: |',
    '          curl --silent --fail --show-error \\',
    '            -X GET \\',
    '            "${{ secrets.COOLIFY_WEBHOOK_URL }}"',
    '',
  );

  return lines.join('\n');
}

export async function generateGithubActions(
  projectName: string,
  outDir: string,
  backend: 'convex' | 'supabase',
): Promise<void> {
  const content = buildWorkflow(projectName, backend);
  const destDir = join(outDir, '.github', 'workflows');
  await mkdir(destDir, { recursive: true });
  await writeFile(join(destDir, 'deploy.yml'), content, 'utf8');
}
