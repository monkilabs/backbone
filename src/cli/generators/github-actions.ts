import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';

const CI_TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'ci',
);

/**
 * True for the stack the rich CI pipeline is written against: Nx `affected`
 * fan-out, the per-app Playwright projects, and the Jest coverage-ratchet
 * targets all exist only on the Nx + Next.js + Playwright path.
 */
function hasRichCi(options: CliOptions): boolean {
  return (
    options.monorepo === 'nx' &&
    options.framework === 'nextjs' &&
    options.testing === 'playwright'
  );
}

/**
 * Removes a `# >>> <marker>` … `# <<< <marker>` block (inclusive) from
 * template content — used to strip steps that don't apply to the selected
 * options (e.g. the Convex codegen check on non-Convex backends).
 */
export function stripMarkedBlock(content: string, marker: string): string {
  const lines = content.split('\n');
  const out: string[] = [];
  let inBlock = false;
  for (const line of lines) {
    if (line.includes(`# >>> ${marker}`)) {
      inBlock = true;
      continue;
    }
    if (line.includes(`# <<< ${marker}`)) {
      inBlock = false;
      continue;
    }
    if (!inBlock) out.push(line);
  }
  return out.join('\n');
}

// Note: the `if: ${{ secrets.X != '' }}` guards below are STEP-level
// conditions, where the secrets context is available (it's only job-level
// `if:` that can't read secrets). Verified against the GitHub Actions
// context-availability matrix — see the alignment plan §7.
function buildSimpleWorkflow(projectName: string, options: CliOptions): string {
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

async function copyTemplate(
  src: string,
  dest: string,
  transform?: (content: string) => string,
): Promise<void> {
  if (transform) {
    const content = await readFile(src, 'utf8');
    await writeFile(dest, transform(content), 'utf8');
  } else {
    await copyFile(src, dest);
  }
}

/**
 * Rich path (Nx + Next.js + Playwright): the full pipeline —
 * `ci.yml` (nx affected lint/test-coverage/build + e2e with browser caching
 * and baseline auto-commit), `tag.yml` (semver + draft release), renovate
 * config, and — with Coolify — the staging/production deploy split built on
 * the `deploy-app` composite action (ghcr + buildx + Coolify API trigger).
 * `mobile-build.yml` is added when Ionic is selected.
 *
 * Every other combination keeps the original single `deploy.yml`.
 */
export async function generateGithubActions(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const workflowsDir = join(outDir, '.github', 'workflows');
  await mkdir(workflowsDir, { recursive: true });

  if (!hasRichCi(options)) {
    await writeFile(join(workflowsDir, 'deploy.yml'), buildSimpleWorkflow(projectName, options), 'utf8');
    return;
  }

  const templateStat = await stat(CI_TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(`[GitHub Actions] CI template directory not found: ${CI_TEMPLATE_DIR}`);
  }

  const stripConvex = options.backend !== 'convex';

  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'ci.yml'), join(workflowsDir, 'ci.yml'));
  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'tag.yml'), join(workflowsDir, 'tag.yml'));
  await copyTemplate(join(CI_TEMPLATE_DIR, 'renovate.json'), join(outDir, 'renovate.json'));

  const setupCiDir = join(outDir, '.github', 'actions', 'setup-ci');
  await mkdir(setupCiDir, { recursive: true });
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'actions', 'setup-ci', 'action.yml'),
    join(setupCiDir, 'action.yml'),
    stripConvex ? (content) => stripMarkedBlock(content, 'convex-verify') : undefined,
  );

  if (options.mobile === 'ionic') {
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'mobile-build.yml'),
      join(workflowsDir, 'mobile-build.yml'),
    );
  }

  if (options.deployment === 'coolify') {
    await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'deploy.yml'), join(workflowsDir, 'deploy.yml'));
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'deploy-production.yml'),
      join(workflowsDir, 'deploy-production.yml'),
    );
    const deployAppDir = join(outDir, '.github', 'actions', 'deploy-app');
    await mkdir(deployAppDir, { recursive: true });
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'actions', 'deploy-app', 'action.yml'),
      join(deployAppDir, 'action.yml'),
    );
  } else {
    // Vercel/Netlify/Cloudflare/none keep the simple deploy workflow alongside
    // the rich CI pipeline.
    await writeFile(join(workflowsDir, 'deploy.yml'), buildSimpleWorkflow(projectName, options), 'utf8');
  }
}
