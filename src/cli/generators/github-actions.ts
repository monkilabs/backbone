import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageDirectories } from '../check/dependabot.js';
import { readRepo } from '../check/repo.js';
import type { CliOptions } from '../types.js';
import { TEMPLATE_NODE_MAJOR } from '../versions.js';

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
 * The npm entry of dependabot.yml with every folder that declares dependencies
 * of its own, such as an Expo app. `/` updates the root's package.json alone:
 * the Nx scaffold has no npm workspaces.
 */
export function withPackageDirectories(dependabot: string, directories: readonly string[]): string {
  const nested = directories.filter((directory) => directory !== '/');
  if (nested.length === 0) return dependabot;
  const list = ['/', ...nested].map((directory) => `      - ${directory}\n`).join('');
  return dependabot.replace(/(- package-ecosystem: npm\n) {4}directory: \/\n/, `$1    directories:\n${list}`);
}

/**
 * True for the stack the rich CI pipeline is written against: Nx `affected`
 * fan-out, the per-app Playwright projects, and the per-project Jest
 * `coverage` targets all exist only on the Nx + Next.js + Playwright path.
 * Exported for the docs generator: the env guide names these workflows only
 * where they are written.
 */
export function hasRichCi(options: CliOptions): boolean {
  return (
    options.monorepo === 'nx' &&
    options.framework === 'nextjs' &&
    options.testing === 'playwright'
  );
}

/**
 * True when a merge to main has something to publish: the app on a host with a
 * deploy step, or a backend that is updated with each merge. Cloudflare and
 * `none` have no step of their own. Exported for the README and the docs.
 */
export function hasDeployWorkflow(options: CliOptions): boolean {
  return (
    ['vercel', 'netlify', 'dokku', 'github-pages'].includes(options.deployment) ||
    options.backend === 'convex' ||
    options.backend === 'prisma'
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
 * Convex backend, `supabase-deploy` only on a Supabase one, and a block that
 * stays loses its markers. Both sit inside the image build's `build-args`
 * block scalar too, where a marker would be text passed to Docker as a build
 * argument. Shared with the Dokku generator, which writes the Dockerfile
 * those blocks pass build args to.
 */
export function forDeployBackend(content: string, backend: CliOptions['backend']): string {
  const convex =
    backend === 'convex'
      ? unwrapMarkedBlock(content, 'convex-deploy')
      : stripMarkedBlock(content, 'convex-deploy');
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
    // A deploy is never cancelled halfway: a newer merge waits for the running
    // one, and GitHub keeps only the newest of the waiting runs, which deploys
    // main's tip.
    'concurrency:',
    '  group: deploy',
    '  cancel-in-progress: false',
    '',
    'permissions:',
    '  contents: read',
    '',
    'jobs:',
    '  deploy:',
    `    name: Deploy ${projectName}`,
    // ARM: cheaper than x64 per minute, and every deploy CLI here (npm
    // packages, Prisma's engines, git over SSH) ships an arm64 build.
    '    runs-on: ubuntu-24.04-arm',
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
    '        with:',
    // A `git push` deploy needs real history: the default fetch-depth of 1 is a
    // shallow clone, and Dokku's receiving end rejects it ("shallow update not
    // allowed"). Only the dokku path pushes, so only it pays for the deep clone.
    ...(options.deployment === 'dokku' ? ['          fetch-depth: 0'] : []),
    // Nothing here talks to GitHub after the checkout; the Dokku push goes
    // over its own SSH key.
    '          persist-credentials: false',
    '',
    '      - name: Setup Node.js',
    `        uses: ${PINNED.setupNode}`,
    '        with:',
    `          node-version: ${TEMPLATE_NODE_MAJOR}`,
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

/** The deploy workflow of every stack without the staging and production seam, or none when it would deploy nothing. */
async function writeSimpleDeploy(projectName: string, workflowsDir: string, options: CliOptions): Promise<void> {
  if (!hasDeployWorkflow(options)) return;
  const dest = join(workflowsDir, 'deploy.yml');
  if (options.deployment === 'github-pages') await copyFile(join(CI_TEMPLATE_DIR, 'workflows', 'pages.yml'), dest);
  else await writeFile(dest, buildSimpleWorkflow(projectName, options), 'utf8');
}

/**
 * Keeps a marked block when `keep` is true (markers dropped) and removes it
 * otherwise. Either way no marker ships: some sit inside YAML block scalars,
 * where a marker line is text, not a comment.
 */
function forOption(content: string, marker: string, keep: boolean): string {
  return keep ? unwrapMarkedBlock(content, marker) : stripMarkedBlock(content, marker);
}

/**
 * How many locale catalogs apps/web/messages holds when the workflows are
 * written. The translation check compares every catalog with en.json, so it is
 * written only once there is a second one to compare.
 */
async function webCatalogCount(outDir: string): Promise<number> {
  const entries = await readdir(join(outDir, 'apps', 'web', 'messages')).catch(() => []);
  return entries.filter((name) => name.endsWith('.json')).length;
}

async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false;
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
 * The workflows of an app with more than one language. `translations.yml`
 * (the shared catalog check) once apps/web/messages holds a second catalog,
 * and `i18n-push.yml` (the source catalog pushed to Tolgee from main) once
 * the i18n generator wrote the script it runs.
 */
async function addTranslationWorkflows(outDir: string, workflowsDir: string): Promise<void> {
  if ((await webCatalogCount(outDir)) > 1) {
    // The scan reads packages/ too, and fails on a directory that is missing.
    const hasPackages = await isDirectory(join(outDir, 'packages'));
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'translations.yml'),
      join(workflowsDir, 'translations.yml'),
      (content) => forOption(content, 'packages-source', hasPackages),
    );
  }
  if ((await stat(join(outDir, 'scripts', 'tolgee', 'push.ts')).catch(() => null))?.isFile()) {
    await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'i18n-push.yml'), join(workflowsDir, 'i18n-push.yml'));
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
 * Rich path (Nx + Next.js + Playwright): the full pipeline, thin callers of
 * the shared actions and reusable workflows of monkilabs/.github, each pinned
 * to a commit —
 * `ci.yml` (read-only: nx affected lint/typecheck/coverage/build, coverage
 * held to main's baseline by the shared coverage-ratchet, each unit's spec
 * held to its acceptance tests by the shared spec-check, its record looked over
 * by unit-record, the
 * production-dependency audit, then `e2e.yml`), `e2e.yml` (the Playwright job
 * as a reusable workflow, gated by the shared e2e-gate), `coverage-baseline.yml`
 * (the ratchet, committed on main after the merge, then the unit records),
 * `cache-maintenance.yml`
 * (deletes a closed PR's caches, prunes superseded ones, keeps the Playwright
 * browsers warm on main), `pin-check.yml` (every action pinned to a commit),
 * `tag.yml` (semver + draft release), `pr-title.yml` (the conventional
 * titles tag.yml reads), `secret-scan.yml`
 * (the org's shared scan, with its `.infisical-scan.toml` allowlist),
 * Dependabot config, and — with Dokku — the staging/production deploy split
 * built on the `build-web-image` → `deploy-convex` → `deploy-dokku` → `smoke-check`
 * actions of monkilabs/.github, which the workflows call pinned to a commit
 * (a native image pushed by digest and cosign-signed, then the Convex deploy,
 * then that digest deployed and probed), with `rollback-production-web.yml`
 * to put an earlier production image back.
 * `mobile-build.yml` is added when Ionic is selected.
 *
 * Every other combination keeps the original single `deploy.yml`, if it has
 * something to deploy. GitHub Pages gets a workflow of its own under that name.
 *
 * Either way, an app with more than one language also gets `translations.yml`
 * (once apps/web/messages holds a second catalog) and `i18n-push.yml` (once
 * scripts/tolgee/push.ts exists).
 */
export async function generateGithubActions(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const workflowsDir = join(outDir, '.github', 'workflows');
  await mkdir(workflowsDir, { recursive: true });

  if (!hasRichCi(options)) {
    await writeSimpleDeploy(projectName, workflowsDir, options);
    // The translation workflows follow the app's languages, not its test
    // runner, so Nx + Next.js on Cypress gets them too.
    await addTranslationWorkflows(outDir, workflowsDir);
    return;
  }

  const templateStat = await stat(CI_TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(`[GitHub Actions] CI template directory not found: ${CI_TEMPLATE_DIR}`);
  }

  const isConvex = options.backend === 'convex';

  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'ci.yml'), join(workflowsDir, 'ci.yml'), (content) =>
    forOption(content, 'convex-url', isConvex),
  );
  // ci.yml calls it. The throwaway backend its signed-in specs run against is
  // Convex's (scripts/e2e-backend.sh), and mobile-e2e exists only with Ionic.
  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'e2e.yml'), join(workflowsDir, 'e2e.yml'), (content) =>
    forOption(
      forOption(forOption(content, 'convex-e2e', isConvex), 'convex-url', isConvex),
      'mobile-e2e',
      options.mobile === 'ionic',
    ),
  );
  // ci.yml is read-only, so the coverage ratchet it no longer commits has to
  // land somewhere: this runs it on main after every merge. One without the
  // other leaves the baseline frozen at whatever the scaffold shipped.
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'workflows', 'coverage-baseline.yml'),
    join(workflowsDir, 'coverage-baseline.yml'),
  );
  // Without it every closed PR's caches stay until GitHub evicts them, and
  // the repository's 10 GB fills with entries no run can read.
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'workflows', 'cache-maintenance.yml'),
    join(workflowsDir, 'cache-maintenance.yml'),
  );
  // A tag can be moved to other code; a commit cannot. This keeps every
  // workflow and action written later pinned the way these are.
  await copyTemplate(join(CI_TEMPLATE_DIR, 'workflows', 'pin-check.yml'), join(workflowsDir, 'pin-check.yml'));
  await addTranslationWorkflows(outDir, workflowsDir);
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
  const packageFolders = await packageDirectories(await readRepo(outDir));
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'dependabot.yml'),
    join(outDir, '.github', 'dependabot.yml'),
    (content) =>
      withPackageDirectories(
        options.deployment === 'dokku'
          ? unwrapMarkedBlock(content, 'dockerfile')
          : stripMarkedBlock(content, 'dockerfile'),
        packageFolders,
      ).replaceAll('{{dependabotDay}}', String(dependabotDay(projectName))),
  );

  const setupCiDir = join(outDir, '.github', 'actions', 'setup-ci');
  await mkdir(setupCiDir, { recursive: true });
  await copyTemplate(
    join(CI_TEMPLATE_DIR, 'actions', 'setup-ci', 'action.yml'),
    join(setupCiDir, 'action.yml'),
    (content) => forOption(content, 'convex-verify', isConvex),
  );

  if (options.mobile === 'ionic') {
    await copyTemplate(
      join(CI_TEMPLATE_DIR, 'workflows', 'mobile-build.yml'),
      join(workflowsDir, 'mobile-build.yml'),
    );
  }

  if (options.deployment === 'dokku') {
    // On a non-Convex backend there is nothing to deploy to Convex, so the
    // deploy-convex job, the deploy job's wait on it, the Convex build arg and
    // the smoke check's Convex probe come out of the workflows. A Supabase
    // backend instead gets its URL and anon key checked and baked into the
    // image. The seam's actions come from monkilabs/.github, so none is
    // written here.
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
  } else {
    // The other hosts have their own small workflow alongside the rich CI pipeline.
    await writeSimpleDeploy(projectName, workflowsDir, options);
  }
}
