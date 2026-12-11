import { createHash } from 'node:crypto';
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
 * Action refs for the generated (non-template) workflow, SHA-pinned with the
 * version in a trailing comment — the same refs the CI templates use, and the
 * form Dependabot updates. Keep these in step with templates/ci/**.
 */
const PINNED = {
  checkout: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7',
  setupNode: 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7',
} as const;

/** Node major used across the generated workflows — matches templates/ci/**. */
const NODE_VERSION = 24;

/**
 * The day of the month (1 to 28) a project's monthly Dependabot run falls on,
 * taken from its name. With one fixed day, every repository scaffolded from
 * this template would open its update PRs at the same hour and queue for the
 * same Actions runners. The name gives each its own day, and the same one on
 * every scaffold; 28 keeps the day inside every month.
 */
export function dependabotDay(projectName: string): number {
  return (createHash('sha256').update(projectName).digest().readUInt32BE(0) % 28) + 1;
}

/**
 * True for the stack the rich CI pipeline is written against: Nx `affected`
 * fan-out, the per-app Playwright projects, and the Jest coverage-ratchet
 * targets all exist only on the Nx + Next.js + Playwright path. Exported for
 * the docs generator: the env guide names these workflows only where they are
 * written.
 */
export function hasRichCi(options: CliOptions): boolean {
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

/**
 * Keeps a `# >>> <marker>` … `# <<< <marker>` block's content and drops only
 * the marker lines. A marker inside a YAML block scalar (build-args) is text,
 * not a comment, so a block that stays must lose its markers.
 */
export function unwrapMarkedBlock(content: string, marker: string): string {
  return content
    .split('\n')
    .filter((line) => !line.includes(`# >>> ${marker}`) && !line.includes(`# <<< ${marker}`))
    .join('\n');
}

/**
 * The Dokku seam's backend-specific blocks: `convex-deploy` stays only on a
 * Convex backend (markers and all, as before), `supabase-deploy` only on a
 * Supabase one, without its markers. Shared with the Dokku generator, which
 * writes the Dockerfile those blocks pass build args to.
 */
export function forDeployBackend(content: string, backend: CliOptions['backend']): string {
  const convex = backend === 'convex' ? content : stripMarkedBlock(content, 'convex-deploy');
  return backend === 'supabase'
    ? unwrapMarkedBlock(convex, 'supabase-deploy')
    : stripMarkedBlock(convex, 'supabase-deploy');
}

// Note: the `if: ${{ secrets.X != '' }}` guards below are STEP-level
// conditions, where the secrets context is available (it's only job-level
// `if:` that can't read secrets). Verified against the GitHub Actions
// context-availability matrix — see the alignment plan §7.
//
// Every secret reaches a `run:` through `env:`, never pasted into the script:
// GitHub substitutes an expression into the text before bash reads it, so a
// value containing a quote, `;` or `$(` changes what runs.
//
// Exported for the template tests, which hold this workflow to the same rules
// as the ones under templates/ci.
export function buildSimpleWorkflow(projectName: string, options: CliOptions): string {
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
    // Without one, a stalled install or deploy holds the runner for GitHub's
    // six-hour default. An install and one deploy finish well inside 20.
    '    timeout-minutes: 20',
    // Checkout only. A job without `permissions:` gets the repository's
    // default token, which on many repositories can write everything.
    '    permissions:',
    '      contents: read',
    '',
    '    steps:',
    '      - name: Checkout',
    `        uses: ${PINNED.checkout}`,
    // A `git push` deploy needs real history: the default fetch-depth of 1 is a
    // shallow clone, and Dokku's receiving end rejects it ("shallow update not
    // allowed"). Only the dokku path pushes, so only it pays for the deep clone.
    ...(options.deployment === 'dokku'
      ? ['        with:', '          fetch-depth: 0']
      : []),
    '',
    '      - name: Setup Node.js',
    `        uses: ${PINNED.setupNode}`,
    '        with:',
    `          node-version: ${NODE_VERSION}`,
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
      '        env:',
      '          VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}',
      '        run: npx vercel --prod --token "$VERCEL_TOKEN"',
      '',
    );
  } else if (options.deployment === 'netlify') {
    lines.push(
      '',
      '      - name: Deploy to Netlify',
      "        if: ${{ secrets.NETLIFY_AUTH_TOKEN != '' }}",
      '        env:',
      '          NETLIFY_AUTH_TOKEN: ${{ secrets.NETLIFY_AUTH_TOKEN }}',
      '          NETLIFY_SITE_ID: ${{ secrets.NETLIFY_SITE_ID }}',
      '        run: npx netlify deploy --prod --auth "$NETLIFY_AUTH_TOKEN" --site "$NETLIFY_SITE_ID"',
      '',
    );
  } else if (options.deployment === 'dokku') {
    // Outside the rich path there is no Dockerfile pipeline to hang a signed,
    // digest-pinned deploy off, so this falls back to Dokku's own git push
    // deploy. The full seam (build → cosign → deploy by digest) is emitted for
    // Nx + Next.js + Playwright projects instead.
    lines.push(
      '',
      '      - name: Deploy to Dokku',
      "        if: ${{ secrets.DOKKU_DEPLOY_SSH_KEY != '' }}",
      // Through the environment, never inlined into the script body: an
      // expression pasted into the shell is re-parsed by bash, so a value
      // containing a quote or backtick changes what runs.
      '        env:',
      '          DEPLOY_KEY: ${{ secrets.DOKKU_DEPLOY_SSH_KEY }}',
      '          KNOWN_HOSTS: ${{ vars.DOKKU_SSH_KNOWN_HOSTS }}',
      '          DOKKU_HOST: ${{ vars.DOKKU_HOST }}',
      '          DOKKU_APP: ${{ vars.DOKKU_APP }}',
      '        run: |',
      '          set -euo pipefail',
      '          umask 077',
      '          mkdir -p ~/.ssh',
      "          printf '%s\\n' \"$DEPLOY_KEY\" > ~/.ssh/id_dokku",
      "          printf '%s\\n' \"$KNOWN_HOSTS\" > ~/.ssh/known_hosts",
      '          chmod 600 ~/.ssh/id_dokku ~/.ssh/known_hosts',
      // Refuse rather than fall back to StrictHostKeyChecking=no: an
      // unauthenticated deploy channel to production is MITM-able, and a
      // swapped host key would be invisible.
      '          test -s ~/.ssh/known_hosts || { echo "known_hosts is empty — refusing an unverified deploy channel" >&2; exit 1; }',
      '          git remote add dokku "dokku@${DOKKU_HOST}:${DOKKU_APP}"',
      '          GIT_SSH_COMMAND="ssh -i ~/.ssh/id_dokku -o UserKnownHostsFile=~/.ssh/known_hosts -o StrictHostKeyChecking=yes" \\',
      '            git push dokku HEAD:refs/heads/main --force',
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
 * The `yaml` range the workflow-YAML guard is written against: `parseDocument`
 * with `uniqueKeys` reporting duplicate keys as errors, as in 2.x. Only this
 * generator adds it, so it lives here rather than in TEMPLATE_VERSIONS.
 */
const YAML_VERSION = '^2.9.1';

/**
 * Installs scripts/verify-workflow-yaml.mjs and wires `npm run
 * verify:workflow-yaml`, which ci.yml runs. The script imports `yaml`, so the
 * dependency is declared here too: a guard that cannot load fails every PR.
 */
async function addWorkflowYamlGuard(outDir: string): Promise<void> {
  const scriptsDir = join(outDir, 'scripts');
  await mkdir(scriptsDir, { recursive: true });
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'scripts', 'verify-workflow-yaml.mjs'),
    join(scriptsDir, 'verify-workflow-yaml.mjs'),
  );

  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8').catch((err: unknown) => {
    throw new Error(
      `[GitHub Actions] ${pkgPath} is missing; the monorepo generator must run first (${String(err)})`,
    );
  });
  const pkg = JSON.parse(pkgRaw) as {
    scripts?: Record<string, string>;
    devDependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.scripts = { ...pkg.scripts, 'verify:workflow-yaml': 'node scripts/verify-workflow-yaml.mjs' };
  pkg.devDependencies = { ...pkg.devDependencies, yaml: YAML_VERSION };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

/**
 * Installs the scripts ci.yml and pr-title.yml run, which import nothing:
 * the production-dependency audit with its (empty) allowlist, and the
 * conventional-title check tag.yml's version bump depends on.
 */
async function addCiScripts(outDir: string): Promise<void> {
  const scriptsDir = join(outDir, 'scripts');
  await mkdir(scriptsDir, { recursive: true });
  for (const script of ['npm-audit-gate.mjs', 'check-pr-title.mjs']) {
    await copyTemplate(join(CI_TEMPLATE_DIR, 'scripts', script), join(scriptsDir, script));
  }
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'npm-audit-allowlist.json'),
    join(outDir, 'npm-audit-allowlist.json'),
  );
}

/**
 * Rich path (Nx + Next.js + Playwright): the full pipeline —
 * `ci.yml` (read-only: nx affected lint/typecheck/test-coverage/build held to
 * main's coverage, the production-dependency audit, and e2e with browser
 * caching), `coverage-baseline.yml` (the ratchet, committed on main after the
 * merge), `tag.yml` (semver + draft release), `pr-title.yml` (the conventional
 * titles tag.yml reads), `secret-scan.yml`
 * (the org's shared scan, with its `.infisical-scan.toml` allowlist), Dependabot
 * config, and — with Dokku — the staging/production deploy split built on the
 * `build-web-image` → `deploy-convex` → `deploy-dokku` → `smoke-check`
 * composite actions (a native image pushed by digest and cosign-signed, then
 * the Convex deploy, then that digest deployed and probed), with
 * `rollback-production-web.yml` to put an earlier production image back.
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

  // The E2E job's throwaway backend is Convex's (scripts/e2e-backend.sh).
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'workflows', 'ci.yml'),
    join(workflowsDir, 'ci.yml'),
    stripConvex ? (content) => stripMarkedBlock(content, 'convex-e2e') : undefined,
  );
  // ci.yml is read-only, so the coverage ratchet it no longer commits has to
  // land somewhere: this runs it on main after every merge. One without the
  // other leaves the baseline frozen at whatever the scaffold shipped.
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'workflows', 'coverage-baseline.yml'),
    join(workflowsDir, 'coverage-baseline.yml'),
  );
  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'tag.yml'), join(workflowsDir, 'tag.yml'));
  // tag.yml picks the version from the subjects merged since the last tag, so
  // the check on them ships with it.
  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'pr-title.yml'), join(workflowsDir, 'pr-title.yml'));
  await addWorkflowYamlGuard(outDir);
  await addCiScripts(outDir);
  // The shared scan fails when the caller has no allowlist file, so the two
  // ship together.
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'workflows', 'secret-scan.yml'),
    join(workflowsDir, 'secret-scan.yml'),
  );
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'infisical-scan.toml'),
    join(outDir, '.infisical-scan.toml'),
    (content) => content.replaceAll('{{projectName}}', projectName),
  );
  // The docker entry watches apps/web/Dockerfile, which only the Dokku
  // generator writes. Without that file Dependabot's docker job finds nothing
  // to update and fails on every scheduled run.
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'dependabot.yml'),
    join(outDir, '.github', 'dependabot.yml'),
    (content) =>
      (options.deployment === 'dokku'
        ? unwrapMarkedBlock(content, 'dockerfile')
        : stripMarkedBlock(content, 'dockerfile')
      ).replaceAll('{{dependabotDay}}', String(dependabotDay(projectName))),
  );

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

  if (options.deployment === 'dokku') {
    // On a non-Convex backend there is nothing to deploy to Convex, so the
    // deploy-convex job, the deploy job's wait on it and the smoke check's
    // Convex probe come out of the workflows, and the action is not written:
    // a job calling an action that does not exist fails at load time. A
    // Supabase backend instead gets its URL and anon key checked and baked
    // into the image.
    const forBackend = (content: string) => forDeployBackend(content, options.backend);

    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'deploy.yml'),
      join(workflowsDir, 'deploy.yml'),
      forBackend,
    );
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'deploy-production.yml'),
      join(workflowsDir, 'deploy-production.yml'),
      forBackend,
    );
    // Deploy Production's gate refuses an older commit once Convex moved on;
    // this is how the website alone goes back.
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'rollback-production-web.yml'),
      join(workflowsDir, 'rollback-production-web.yml'),
      forBackend,
    );
    // The release seam, in pipeline order: build + sign, deploy the backend
    // once the image exists, flip Dokku, then prove the plane serves.
    // `deploy-dokku` is driven entirely by its inputs and stays as close to
    // its upstream as SYNC-MANIFEST.json records, so don't customise it here.
    const seam = [
      'build-web-image',
      ...(stripConvex ? [] : ['deploy-convex']),
      'deploy-dokku',
      'smoke-check',
    ];
    for (const action of seam) {
      const actionDir = join(outDir, '.github', 'actions', action);
      await mkdir(actionDir, { recursive: true });
      await copyTemplate(
        join(CI_TEMPLATE_DIR, 'actions', action, 'action.yml'),
        join(actionDir, 'action.yml'),
        forBackend,
      );
    }
  } else {
    // Vercel/Netlify/Cloudflare/none keep the simple deploy workflow alongside
    // the rich CI pipeline.
    await writeFile(join(workflowsDir, 'deploy.yml'), buildSimpleWorkflow(projectName, options), 'utf8');
  }
}
