import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

function buildWorkflow(projectName: string, options: CliOptions): string {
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

  if (options.backend === 'convex') {
    lines.push(
      '',
      '      - name: Deploy Convex functions',
      "        if: ${{ secrets.CONVEX_DEPLOY_KEY != '' }}",
      '        run: npx convex deploy',
      '        env:',
      '          CONVEX_DEPLOY_KEY: ${{ secrets.CONVEX_DEPLOY_KEY }}',
    );
  }

  if (options.backend === 'prisma') {
    lines.push(
      '',
      '      - name: Run Prisma migrations',
      "        if: ${{ secrets.DATABASE_URL != '' }}",
      '        run: npx prisma migrate deploy',
      '        env:',
      '          DATABASE_URL: ${{ secrets.DATABASE_URL }}',
    );
  }

  if (options.deployment === 'none') {
    lines.push('');
  } else if (options.deployment === 'vercel') {
    lines.push(
      '',
      '      - name: Deploy to Vercel',
      "        if: ${{ secrets.VERCEL_TOKEN != '' }}",
      '        run: npx vercel --prod --token ${{ secrets.VERCEL_TOKEN }}',
      '',
    );
  } else if (options.deployment === 'netlify') {
    lines.push(
      '',
      '      - name: Deploy to Netlify',
      "        if: ${{ secrets.NETLIFY_AUTH_TOKEN != '' }}",
      '        run: npx netlify deploy --prod --auth ${{ secrets.NETLIFY_AUTH_TOKEN }} --site ${{ secrets.NETLIFY_SITE_ID }}',
      '',
    );
  } else if (options.deployment === 'coolify') {
    lines.push(
      '',
      '      - name: Trigger Coolify deployment',
      "        if: ${{ secrets.COOLIFY_WEBHOOK_URL != '' }}",
      '        run: |',
      '          curl --silent --fail --show-error \\',
      '            -X GET \\',
      '            "${{ secrets.COOLIFY_WEBHOOK_URL }}"',
      '',
    );
  }

  return lines.join('\n');
}

export async function generateGithubActions(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const content = buildWorkflow(projectName, options);
  const destDir = join(outDir, '.github', 'workflows');
  await mkdir(destDir, { recursive: true });
  await writeFile(join(destDir, 'deploy.yml'), content, 'utf8');
}
