import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectDocBlocks } from '../cli/generators/docs.js';
import { buildSimpleWorkflow } from '../cli/generators/github-actions.js';
import type { CliOptions } from '../cli/types.js';

/**
 * Asserts invariants of the SHIPPED template files, read from the real
 * filesystem. The generator tests run against an in-memory fixture, so they
 * verify wiring but can say nothing about template content — these do.
 */
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const read = (rel: string) => readFileSync(join(TEMPLATES, rel), 'utf8');

/** The version comment beside a pinned SHA: a release tag, or the monkilabs/.github pull request that made the commit. */
const PIN_COMMENT = String.raw`v[0-9]+(\.[0-9]+)*|monkilabs/\.github#[0-9]+`;

function yamlFilesIn(dir: string): string[] {
  return readdirSync(join(TEMPLATES, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return yamlFilesIn(rel);
    return entry.name.endsWith('.yml') ? [rel] : [];
  });
}

/** Every `.yml` under templates/ci and templates/light, as a path relative to templates/. */
const ciYamlFiles = (): string[] => ['ci', 'light'].flatMap(yamlFilesIn);

describe('the web app and the instructions for agents', () => {
  // `next dev` writes an AGENTS.md of its own unless both are off, and the
  // repository already has instructions, kept by OpenCastle.
  it.each(['apps/web', 'static-export/web'])('%s/next.config.ts leaves them to the repository', (app) => {
    const config = read(`${app}/next.config.ts`);
    expect(config).toContain('agentRules: false');
    expect(config).toContain('agentUpgrade: false');
  });
});

const ciWorkflows = () => [
  ...readdirSync(join(TEMPLATES, 'ci/workflows'))
    .filter((f) => f.endsWith('.yml'))
    .map((f) => `ci/workflows/${f}`),
  'light/ci.yml',
];

/**
 * The single `deploy.yml` the generator writes for every stack off the rich
 * path, for each deployment target and each backend that adds a step.
 */
function simpleWorkflows(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const deployment of ['none', 'vercel', 'netlify', 'cloudflare', 'dokku'] as const) {
    for (const backend of ['convex', 'prisma', 'supabase'] as const) {
      const options = {
        projectName: 'demo', monorepo: 'turborepo', framework: 'astro', backend, cms: 'none',
        testing: 'none', deployment, mobile: 'none', packages: { uiLib: false, emailLib: false, llmLib: false },
        payments: 'none', observability: 'none',
      } as unknown as CliOptions;
      out.push([`simple deploy.yml (${deployment}, ${backend})`, buildSimpleWorkflow('demo', options)]);
    }
  }
  return out;
}

/**
 * A YAML block-scalar header: `|` or `>`, then an indentation indicator (1-9)
 * and a chomping indicator (`+` or `-`) in either order, each optional, then
 * an optional comment (YAML 1.2, 8.1.1).
 */
const BLOCK_SCALAR_HEADER = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?(?:\s+#.*)?$/;

/**
 * The body of every `run:` in a workflow or action: the block under a
 * block-scalar header, or an inline value with any more-indented lines that
 * continue it (a plain or quoted scalar may span lines).
 */
function runBodies(content: string): string[] {
  const lines = content.split('\n');
  const bodies: string[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^(\s*)(-\s+)?run:(.*)$/);
    if (!m) return;
    const indent = m[1].length + (m[2]?.length ?? 0);
    const value = m[3].trim();
    const rest: string[] = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== '' && next.length - next.trimStart().length <= indent) break;
      rest.push(next);
    }
    while (rest.length > 0 && rest[rest.length - 1].trim() === '') rest.pop();
    bodies.push(BLOCK_SCALAR_HEADER.test(value) ? rest.join('\n') : [value, ...rest].join('\n'));
  });
  return bodies;
}

/**
 * A workflow's jobs as `id -> block`: a job id is a key at exactly two spaces
 * under the top-level `jobs:`. A text scan, like nxCachePaths below: these are
 * hand-formatted files and the shape is unambiguous.
 */
function jobs(content: string): Map<string, string> {
  const lines = content.split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const out = new Map<string, string>();
  if (start === -1) return out;
  let id: string | null = null;
  let body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line) && !line.startsWith('#')) break; // next top-level key
    const key = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (key) {
      if (id) out.set(id, body.join('\n'));
      id = key[1];
      body = [];
    } else if (id) {
      body.push(line);
    }
  }
  if (id) out.set(id, body.join('\n'));
  return out;
}

/** The scopes a block grants under its `permissions:` key at `indent`, or null when it has none. */
function permissionsAt(block: string, indent: number): string[] | null {
  const lines = block.split('\n');
  const pad = ' '.repeat(indent);
  const i = lines.findIndex((l) => l.startsWith(`${pad}permissions:`) && l[indent] === 'p');
  if (i === -1) return null;
  const inline = lines[i].slice(indent + 'permissions:'.length).replace(/#.*/, '').trim();
  if (inline) return [inline];
  const scopes: string[] = [];
  for (const next of lines.slice(i + 1)) {
    if (next.trim() === '' || next.trim().startsWith('#')) continue;
    if (next.length - next.trimStart().length <= indent) break;
    scopes.push(next.replace(/#.*/, '').trim());
  }
  return scopes;
}

// The build, Convex deploy, Dokku deploy and smoke check are the shared
// actions of monkilabs/.github, tested there; shared-deploy-actions.test.ts
// checks the calls. These check the workflows around them.
describe('templates/ci deploy seam', () => {
  const shared = (action: string) => `uses: monkilabs/.github/actions/${action}@`;

  // The layer cache is a registry ref per scope, so each plane builds with
  // its own: type=gha never deleted a replaced generation.
  it('builds each plane with a layer cache of its own', () => {
    for (const [wf, plane] of [
      ['ci/workflows/deploy.yml', 'staging'],
      ['ci/workflows/deploy-production.yml', 'production'],
    ] as const) {
      expect(jobs(read(wf)).get('build'), wf).toContain(`cache-scope: ${plane}`);
    }
  });

  // The build action signs the digest it pushed, and deploy-dokku verifies it.
  it('deploys the digest the build pushed, never a tag', () => {
    for (const wf of ['ci/workflows/deploy.yml', 'ci/workflows/deploy-production.yml']) {
      expect(read(wf)).toContain('@${{ needs.build.outputs.digest }}');
      expect(jobs(read(wf)).get('build'), wf).not.toMatch(/^\s+sign:/m);
    }
  });

  it('gates each plane on a fail-closed check before anything is built', () => {
    for (const [wf, plane] of [
      ['ci/workflows/deploy.yml', 'staging'],
      ['ci/workflows/deploy-production.yml', 'production'],
    ] as const) {
      const content = read(wf);
      expect(content).toContain(`Verify the ${plane} plane is configured`);
      expect(jobs(content).get('prepare'), wf).toContain(`Verify the ${plane} plane is configured`);
      expect(content.indexOf('plane is configured')).toBeLessThan(
        content.indexOf('actions/build-web-image'),
      );
    }
  });

  // The backend deploy is the one step that cannot be retried for free. Run
  // before the build, a failed build left the backend ahead of a frontend that
  // never shipped.
  it('deploys Convex only once the image is built and signed, and flips Dokku after it', () => {
    for (const [wf, plane] of [
      ['ci/workflows/deploy.yml', 'staging'],
      ['ci/workflows/deploy-production.yml', 'production'],
    ] as const) {
      const found = jobs(read(wf));
      const convex = found.get('deploy-convex') ?? '';
      expect(convex, `${wf} has no deploy-convex job`).toContain(shared('deploy-convex'));
      expect(convex, wf).toMatch(/needs: (build|\[prepare, build\])\n/);
      expect(convex, wf).toContain(`plane: ${plane}`);
      // The check compares the credentials with the URL the image was built with.
      expect(convex, wf).toContain('convex-url: ${{ vars.NEXT_PUBLIC_CONVEX_URL }}');
      // Production's deploy job also needs `prepare`, whose outputs it records.
      expect(found.get('deploy'), wf).toMatch(/needs:\n(\s+- prepare\n)?\s+- build\n(.*\n)*?\s+- deploy-convex\n/);
      expect(found.get('prepare'), wf).not.toMatch(/convex deploy|deploy-convex/);
      expect(found.get('build'), wf).not.toMatch(/convex deploy|deploy-convex/);
    }
    // A rollback to an older tag must roll the functions back with the image.
    expect(jobs(read('ci/workflows/deploy-production.yml')).get('deploy-convex')).toContain(
      'ref: ${{ needs.prepare.outputs.sha }}',
    );
  });

  // Redeploying an older tag is the usual rollback; a 100-commit window
  // refused it as "not on main history".
  it('reads full history for the production ancestry gate', () => {
    const prepare = (jobs(read('ci/workflows/deploy-production.yml')).get('prepare') ?? '')
      .split('\n')
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');
    expect(prepare).toContain('fetch-depth: 0');
    expect(prepare).toContain('git fetch --force origin main:refs/remotes/origin/main');
    expect(prepare).toContain('git merge-base --is-ancestor HEAD refs/remotes/origin/main');
    expect(prepare).not.toMatch(/fetch-depth: [1-9]|--depth/);
  });

  // `npm audit fix` changes only the lockfile, and it is in the image.
  it('deploys staging and cuts a release for a lockfile-only change', () => {
    for (const wf of ['ci/workflows/deploy.yml', 'ci/workflows/tag.yml']) {
      const content = read(wf);
      for (const path of ['package-lock.json', '.npmrc', 'nx.json', 'tsconfig.base.json']) {
        expect(content, `${wf} does not trigger on ${path}`).toContain(`      - '${path}'`);
      }
    }
  });

  // The flip reports success once the container accepts a connection.
  it('smoke-checks each plane after the flip', () => {
    for (const wf of ['ci/workflows/deploy.yml', 'ci/workflows/deploy-production.yml']) {
      const deploy = jobs(read(wf)).get('deploy') ?? '';
      expect(deploy.indexOf(shared('smoke-check')), wf).toBeGreaterThan(deploy.indexOf(shared('deploy-dokku')));
      expect(deploy.indexOf(shared('deploy-dokku')), wf).toBeGreaterThan(-1);
      expect(deploy, wf).toContain('convex-query: userSettings:getSettings');
    }
  });

  // The smoke check names a query in another template: it must stay public,
  // argument-free and answer without a session, or every deploy goes red.
  it('smoke-checks a Convex query that exists in the backend template', () => {
    const settings = read('backend/convex/userSettings.ts');
    expect(settings).toMatch(/export const getSettings = query\(\{\s*args: \{\},/);
    expect(settings).toMatch(/getSettings = query\(\{[^]*?if \(userId === null\) return null;/);
  });

  // The signature is read with GHCR_READ_TOKEN, so the token needs no packages
  // scope. Only the Convex deploy checks out; the deploy job's actions read
  // nothing from the repository.
  it('gives the Convex job nothing beyond a checkout, and the deploy job nothing at all', () => {
    for (const wf of ['ci/workflows/deploy.yml', 'ci/workflows/deploy-production.yml']) {
      const found = jobs(read(wf));
      expect(permissionsAt(found.get('deploy-convex') ?? '', 4), `${wf} job 'deploy-convex'`).toEqual(['contents: read']);
      expect(permissionsAt(found.get('deploy') ?? '', 4), `${wf} job 'deploy'`).toEqual(['{}']);
    }
  });

  it('pins every action to a 40-char SHA', () => {
    // Every workflow and action under templates/ci, so a newly added one is
    // covered without anyone remembering to list it here.
    const files = ciYamlFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      // Anchored to the start of a line: an unanchored /uses:/ also matches
      // the tail of `statuses: write`.
      for (const [, ref] of read(f).matchAll(/^\s*uses:\s+([^\s.][^\s]*)/gm)) {
        expect(ref, `${f} has an unpinned action: ${ref}`).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });

  it('groups dependency sets that must move together', () => {
    // A partial bump across any of these breaks the build in a way that reads
    // like something else: two Playwright versions make it refuse to collect
    // any test at all ("did not expect test.describe() to be called here").
    const dependabot = read('ci/dependabot.yml');
    for (const group of ['nx:', 'react-next:', 'convex:', 'playwright:']) {
      expect(dependabot, `dependabot.yml lost the ${group} group`).toContain(group);
    }
    // @nx/playwright is versioned with Nx — it must stay in the nx group.
    const pw = dependabot.slice(dependabot.indexOf('playwright:'));
    expect(pw.slice(0, 200)).not.toContain('@nx/playwright');
  });

  it('runs every Dependabot entry monthly on the project day, with a 5-day cooldown', () => {
    const entriesOf = (file: string) => read(file).split(/^ {2}- package-ecosystem: /m).slice(1);
    const full = entriesOf('ci/dependabot.yml');
    const light = entriesOf('light/dependabot.yml');
    expect(full.map((e) => e.split('\n')[0])).toEqual(['npm', 'github-actions', 'docker']);
    expect(light.map((e) => e.split('\n')[0])).toEqual(['npm', 'github-actions']);
    for (const entry of [...full, ...light]) {
      const name = entry.split('\n')[0];
      expect(entry, name).toMatch(/^ {6}interval: cron\n {6}cronjob: '0 6 \{\{dependabotDay\}\} \* \*'$/m);
      expect(entry, name).toMatch(/^ {4}cooldown:\n {6}default-days: 5$/m);
      expect(entry, name).not.toMatch(/interval: (daily|weekly)/);
    }
  });

  it('has Dependabot update the composite actions as well as the workflows', () => {
    // `directory: /` reads .github/workflows only, and the setup-ci and deploy
    // composites pin actions too.
    expect(read('ci/dependabot.yml')).toMatch(
      /package-ecosystem: github-actions\n(?: {4}#.*\n)*? {4}directories:\n {6}- \/\n {6}- \/\.github\/actions\/\*\n/,
    );
  });

  it('keeps the release-bump pipeline off pipefail, with a recorded reason', () => {
    // `grep -q` exits on first match and SIGPIPEs the writer; under pipefail
    // that 141 reads as "no match", so a BREAKING CHANGE would cut a patch.
    const tag = read('ci/workflows/tag.yml');
    expect(tag).toContain('# no-pipefail:');
    expect(tag).not.toContain('set -euo pipefail');
  });
});

describe('templates/ci token permissions and the coverage ratchet', () => {
  // A job with no `permissions:` gets the repository's default token, which on
  // many repositories is read-write on everything.
  it('scopes the token of every job in every workflow', () => {
    const workflows: Array<[string, string]> = [
      ...ciWorkflows().map((wf): [string, string] => [wf, read(wf)]),
      ...simpleWorkflows(),
    ];
    for (const [wf, content] of workflows) {
      const workflowLevel = permissionsAt(content, 0);
      const found = jobs(content);
      expect(found.size, `${wf} has no jobs the scan can see`).toBeGreaterThan(0);
      for (const [id, block] of found) {
        expect(
          permissionsAt(block, 4) ?? workflowLevel,
          `${wf} job '${id}' runs with the default token permissions`,
        ).not.toBeNull();
      }
    }
  });

  // GitHub substitutes an expression into the script text before bash reads
  // it, so a value with a quote, `;` or `$(` in it changes what runs. Values
  // reach a script through `env:`.
  // A header the reader took for a one-line value would hide its whole block
  // from the check below.
  it.each([
    ['|'], ['>'], ['|-'], ['|+'], ['>-'], ['>+'], ['|2'], ['>1'], ['|2-'], ['|-2'], ['>+3'], ['|  '],
    ['| # the script'], ['>- # folded'],
  ])('reads the block under `run: %s` as the body', (header) => {
    const yaml = ['steps:', `  - run: ${header}`, '      echo "${{ github.ref }}"', '    env: {}'].join('\n');
    expect(runBodies(yaml)).toEqual(['      echo "${{ github.ref }}"']);
  });

  it('reads a value continued on more-indented lines as part of the body', () => {
    const plain = ['steps:', '  - run: echo one', '      "${{ github.ref }}"', '  - run: echo two'].join('\n');
    expect(runBodies(plain)).toEqual(['echo one\n      "${{ github.ref }}"', 'echo two']);
    const below = ['steps:', '  - run:', '      echo "${{ github.ref }}"'].join('\n');
    expect(runBodies(below).join('\n')).toContain('${{ github.ref }}');
  });

  it('never pastes an expression into a run: body', () => {
    const files: Array<[string, string]> = [
      ...ciYamlFiles().map((f): [string, string] => [f, read(f)]),
      ...simpleWorkflows(),
    ];
    for (const [file, content] of files) {
      for (const body of runBodies(content)) {
        expect(body, `${file} pastes an expression into run:`).not.toContain('${{');
      }
    }
  });

  // PR CI used to push a baseline commit and write its own green "Test"
  // status onto it before the build had run, so a PR whose build failed could
  // still pass a required "Test" check.
  it('keeps PR CI read-only, with no commit and no forwarded status', () => {
    const ci = read('ci/workflows/ci.yml');
    for (const [id, block] of jobs(ci)) {
      // unit-record looks up which commits the pull request holds.
      const allowed = id === 'test' ? ['contents: read', 'pull-requests: read'] : ['contents: read'];
      expect(permissionsAt(block, 4), `ci.yml job '${id}'`).toEqual(allowed);
    }
    expect(ci).not.toMatch(/^\s*statuses:/m);
    expect(ci).not.toContain('createCommitStatus');
    expect(ci).not.toContain('git push');
    expect(ci).not.toContain('git commit');
  });

  it('ratchets the baseline on main after the merge, from a real run', () => {
    const workflow = read('ci/workflows/coverage-baseline.yml');
    expect(workflow).toMatch(/on:\s*\n\s+push:\s*\n\s+branches:\s*\n\s+- main/);
    const [ratchet] = [...jobs(workflow).values()];
    expect(permissionsAt(ratchet, 4)).toEqual(['contents: write']);
    // workflow_dispatch runs on any branch, and a push of HEAD to main from a
    // branch that descends from it fast-forwards its unreviewed commits onto
    // main. The shared action refuses that push; this stops the run sooner.
    expect(ratchet).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m);
    // The rules and the guarded push are the shared action's.
    expect(ratchet).toMatch(
      /uses: monkilabs\/\.github\/actions\/coverage-ratchet@[0-9a-f]{40} # monkilabs\/\.github#\d+\n\s+with:\n\s+mode: ratchet\n\s+push: true\n/,
    );
    expect(ratchet).not.toContain('git push');
    // A cache hit replays the coverage run, so the baseline would describe a
    // PR's run rather than main's own.
    const run = ratchet.indexOf('npx nx run-many -t coverage --skip-nx-cache');
    expect(run).toBeGreaterThan(-1);
    expect(run).toBeLessThan(ratchet.indexOf('mode: ratchet'));
    // Serialised, and a newer merge cancels the running ratchet: the push
    // drops numbers measured on a tip main has moved past, so an overtaken
    // run's minutes buy nothing.
    expect(workflow).toMatch(/concurrency:\s*\n\s+group: coverage-baseline\s*\n\s+cancel-in-progress: true/);
  });

  // The PR's own copy of the baseline could lower a number and pass; the
  // floor holds it to main's.
  it('checks PR coverage against the baseline, floored at main\'s copy', () => {
    const test = jobs(read('ci/workflows/ci.yml')).get('test') ?? '';
    const run = test.indexOf('npx tsx scripts/nx-affected.ts --target=coverage');
    const check = test.indexOf('mode: check');
    expect(run).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(run);
    expect(test).toMatch(
      /uses: monkilabs\/\.github\/actions\/coverage-ratchet@[0-9a-f]{40} # monkilabs\/\.github#\d+\n\s+with:\n\s+mode: check\n\s+projects: \$\{\{ steps\.measured\.outputs\.projects \}\}\n\s+floor-from-default-branch: true\n/,
    );
    // Nx prints a JSON array to an agent's shell unless told not to.
    expect(test).toContain('--withTarget=coverage --base=origin/main --head=HEAD --json=false');
  });

  // Not through `nx affected`: a spec and its tests can stop agreeing in a pull
  // request that touches only one of them, or a SPEC.md outside every project.
  it('checks every spec against its tests in PR CI, whatever the PR affects', () => {
    const test = jobs(read('ci/workflows/ci.yml')).get('test') ?? '';
    expect(test).toMatch(/ {8}uses: monkilabs\/\.github\/actions\/spec-check@[0-9a-f]{40} # monkilabs\/\.github#\d+\n\n/);
  });

  // The record says who built a unit. A pull request cannot vouch for itself, so
  // CI only looks, and the record is written after the merge.
  it('looks at the unit records in PR CI and writes them on main, after the ratchet', () => {
    const test = jobs(read('ci/workflows/ci.yml')).get('test') ?? '';
    expect(test).toMatch(/uses: monkilabs\/\.github\/actions\/unit-record@[0-9a-f]{40} # monkilabs\/\.github#\d+\n\s+with:\n\s+mode: report\n/);
    expect(test).toMatch(/permissions:\n\s+contents: read\n(\s+#.*\n)*\s+pull-requests: read\n/);

    const records = jobs(read('ci/workflows/coverage-baseline.yml')).get('records') ?? '';
    expect(records).toContain('needs: ratchet');
    // Both write to main: neither may start while the other can still push.
    expect(records).toContain("if: ${{ !cancelled() && github.ref == 'refs/heads/main' }}");
    // The called job asks for both, and a caller that grants less does not start.
    expect(records).toMatch(/permissions:\n\s+contents: write\n\s+pull-requests: read\n/);
    expect(records).toMatch(/uses: monkilabs\/\.github\/\.github\/workflows\/unit-record\.yml@[0-9a-f]{40} # monkilabs\/\.github#\d+\n/);
  });

  // A composite is validated only when a job loads it, so a duplicate key or a
  // call site out of step with the action merges green and fails the deploy.
  it('runs the strict workflow-YAML guard in PR CI', () => {
    expect(read('ci/workflows/ci.yml')).toContain('run: npm run verify:workflow-yaml');
    const guard = read('ci/scripts/verify-workflow-yaml.mjs');
    expect(guard).toContain('uniqueKeys: true');
    expect(guard).toContain('does not pass required input');
    expect(guard).toContain('is declared but never referenced');
    expect(guard).toContain('process.exit(1)');
  });

  // Libraries with no build target are otherwise never type-checked.
  it('typechecks the affected projects in PR CI', () => {
    expect(read('ci/workflows/ci.yml')).toContain(
      'npx tsx scripts/nx-affected.ts --target=typecheck --base=origin/main --head=HEAD',
    );
  });

  // PR CI runs in no environment, so `vars.NEXT_PUBLIC_CONVEX_URL` there is a
  // repo-level value that can name a real plane, and a made-up cloud name can
  // be claimed by someone else. Loopback reaches nothing.
  it('builds CI bundles against a loopback Convex URL only', () => {
    for (const wf of ['ci/workflows/ci.yml', 'ci/workflows/mobile-build.yml']) {
      const content = read(wf);
      expect(content, wf).not.toContain('convex.cloud');
      expect(content, wf).not.toContain('vars.NEXT_PUBLIC_CONVEX_URL');
      expect(content, wf).toContain("'http://127.0.0.1:3210'");
    }
  });

  // A `'**.md'` paths-ignore also skips Markdown the apps render.
  it('runs PR CI for app Markdown while skipping docs-only changes', () => {
    const ci = read('ci/workflows/ci.yml');
    expect(ci).not.toMatch(/^\s*paths-ignore:/m);
    for (const pattern of ["- '**'", "- '!**.md'", "- 'apps/**/*.md'", "- '!**/README.md'", "- '!docs/**'"]) {
      expect(ci).toContain(pattern);
    }
    // Later patterns win, so the carve-out must follow the exclusion.
    expect(ci.indexOf("- 'apps/**/*.md'")).toBeGreaterThan(ci.indexOf("- '!**.md'"));
  });

  it('keys the Playwright browser cache by architecture, where the warm copy is saved too', () => {
    const key = 'key: playwright-${{ runner.os }}-${{ runner.arch }}-${{ steps.playwright-version.outputs.version }}';
    expect(read('ci/workflows/e2e.yml')).toContain(key);
    // cache-maintenance.yml keeps the copy every PR restores, on main, under
    // the same key on the same runner.
    const warm = jobs(read('ci/workflows/cache-maintenance.yml')).get('warm-playwright') ?? '';
    expect(warm).toContain(key);
    expect(warm).toMatch(/^ {4}runs-on: ubuntu-24\.04-arm$/m);
    expect(jobs(read('ci/workflows/e2e.yml')).get('e2e')).toMatch(/^ {4}runs-on: ubuntu-24\.04-arm$/m);
  });
});

/**
 * Each step that uses `action` (a prefix such as `actions/checkout@`): the
 * comment lines right above the step, and the step's own lines.
 */
function stepsUsing(content: string, action: string): Array<{ comments: string; body: string }> {
  const lines = content.split('\n');
  const out: Array<{ comments: string; body: string }> = [];
  lines.forEach((line, i) => {
    if (!line.includes(`uses: ${action}`)) return;
    let start = i;
    while (start > 0 && !/^\s*- /.test(lines[start])) start--;
    const dash = lines[start].search(/-/);
    let end = start + 1;
    while (end < lines.length && (lines[end].trim() === '' || lines[end].search(/\S/) > dash)) end++;
    let top = start;
    while (top > 0 && /^\s*#/.test(lines[top - 1])) top--;
    out.push({ comments: lines.slice(top, start).join('\n'), body: lines.slice(start, end).join('\n') });
  });
  return out;
}

describe('templates/ci workflow defaults', () => {
  const workflows = (): Array<[string, string]> => ciWorkflows().map((wf): [string, string] => [wf, read(wf)]);
  /** A job that calls a reusable workflow: it has no runner, steps or timeout of its own. */
  const callsWorkflow = (block: string) => /^ {4}uses: /m.test(block);

  // Without one, a stalled step holds the runner for GitHub's six-hour default.
  it('caps every job with a timeout', () => {
    for (const [wf, content] of [...workflows(), ...simpleWorkflows()]) {
      for (const [id, block] of jobs(content)) {
        if (callsWorkflow(block)) continue;
        expect(block, `${wf} job '${id}' has no timeout-minutes`).toMatch(/^ {4}timeout-minutes: \S/m);
      }
    }
  });

  // By job shape: slim for a short job with no Docker or browser, ARM for
  // Node, Nx, Jest and Playwright, x64 only where an amd64 image or the
  // Android tools need it. ubuntu-latest moves to a new image on GitHub's
  // schedule.
  it('picks a named runner for every job, never ubuntu-latest', () => {
    const runners = new Set(['ubuntu-slim', 'ubuntu-24.04-arm', 'ubuntu-24.04']);
    for (const [wf, content] of [...workflows(), ...simpleWorkflows()]) {
      expect(content, wf).not.toContain('ubuntu-latest');
      for (const [id, block] of jobs(content)) {
        if (callsWorkflow(block)) continue;
        const runner = block.match(/^ {4}runs-on: (\S+)/m)?.[1];
        expect(runners.has(runner ?? ''), `${wf} job '${id}' runs on ${runner}`).toBe(true);
      }
    }
  });

  it('starts every workflow read-only, so a job raises only what it needs', () => {
    for (const [wf, content] of [...workflows(), ...simpleWorkflows()]) {
      expect(permissionsAt(content, 0), wf).toEqual(['contents: read']);
    }
  });

  // The comment is what a reader and Dependabot go by, and the shape the
  // generated pin-check.yml accepts.
  it('pins every action and reusable workflow to a commit, with its version beside it', () => {
    const files: Array<[string, string]> = [
      ...ciYamlFiles().map((f): [string, string] => [f, read(f)]),
      ...simpleWorkflows(),
    ];
    const comment = new RegExp(`^ # (?:${PIN_COMMENT})$`);
    for (const [file, content] of files) {
      for (const [, ref, rest] of content.matchAll(/^\s*(?:-\s+)?uses:\s+([^\s.][^\s]*)(.*)$/gm)) {
        expect(ref, `${file} has an unpinned action: ${ref}`).toMatch(/@[0-9a-f]{40}$/);
        expect(rest, `${file}: ${ref} has no version comment`).toMatch(comment);
      }
    }
    expect(read('ci/workflows/pin-check.yml')).toContain(`comment-pattern: '${PIN_COMMENT}'`);
  });

  // Pull requests cancel the run a newer push makes stale; production,
  // tags and releases queue. A called workflow runs in its caller's group.
  it('gives every workflow a concurrency group', () => {
    for (const [wf, content] of [...workflows(), ...simpleWorkflows()]) {
      if (/^on:\n {2}workflow_call:/m.test(content)) continue;
      expect(content, wf).toMatch(/^(?: {4})?concurrency:\n/m);
    }
    for (const wf of ['deploy-production.yml', 'rollback-production-web.yml', 'tag.yml']) {
      expect(read(`ci/workflows/${wf}`), wf).toMatch(/concurrency:\n(?:\s*#.*\n)*\s+group: .+\n\s+cancel-in-progress: false\n/);
    }
  });

  // A draft runs nothing; marking it ready runs everything. The secret scan
  // runs on drafts on purpose (a pushed secret is exposed either way), and
  // cache maintenance runs only when a pull request closes.
  it('skips drafts in every job a pull request starts, and runs once one is marked ready', () => {
    const exempt = new Set(['ci/workflows/secret-scan.yml', 'ci/workflows/cache-maintenance.yml']);
    let checked = 0;
    for (const [wf, content] of workflows()) {
      if (exempt.has(wf) || !/^ {2}pull_request:/m.test(content)) continue;
      expect(content, wf).toMatch(/types: \[[^\]]*\bready_for_review\b[^\]]*\]/);
      for (const [id, block] of jobs(content)) {
        // Skipped with the job it waits on.
        if (/^ {4}needs: /m.test(block)) continue;
        // On the line of the `if:`, or in the folded block under it.
        expect(block, `${wf} job '${id}' runs on drafts`).toMatch(/^ {4}if: (?:>-\n(?: {6}.*\n)*? {6})?.*\bdraft\b/m);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4);
  });

  // actions/checkout leaves the token in .git/config, where every later step
  // can read it. A checkout keeps it only where a step after it fetches or
  // pushes, and says so.
  it('drops the checkout credentials unless a comment says which step needs them', () => {
    const files: Array<[string, string]> = [
      ...ciYamlFiles().map((f): [string, string] => [f, read(f)]),
      ...simpleWorkflows(),
    ];
    let checked = 0;
    for (const [file, content] of files) {
      for (const { comments, body } of stepsUsing(content, 'actions/checkout@')) {
        checked++;
        if (/persist-credentials: false/.test(body)) continue;
        expect(comments, `${file}: a checkout keeps its credentials with no reason given\n${body}`).toMatch(
          /credentials kept|kept credentials/i,
        );
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('keeps every uploaded artifact for a set number of days', () => {
    for (const f of ciYamlFiles()) {
      for (const { body } of stepsUsing(read(f), 'actions/upload-artifact@')) {
        expect(body, `${f} uploads an artifact with no retention-days`).toMatch(/retention-days: \d+/);
      }
    }
  });

  // A scheduled run fails with nobody watching it.
  it('reports a failed scheduled run through the alert webhook', () => {
    let scheduled = 0;
    for (const [wf, content] of workflows()) {
      if (!/^ {2}schedule:/m.test(content)) continue;
      scheduled++;
      expect(content, wf).toMatch(
        /notify-webhook@[0-9a-f]{40}|alert-webhook-url: \$\{\{ secrets\.ALERT_WEBHOOK_URL \}\}/,
      );
    }
    expect(scheduled).toBeGreaterThan(0);
    // The secret is the scaffold's to set, so its guide names it.
    expect(read('docs/env-vars-management.md')).toContain('`ALERT_WEBHOOK_URL`');
  });
});

describe('templates/ci secret scan', () => {
  const workflow = () => read('ci/workflows/secret-scan.yml');

  // A new secret fails the PR; a push to main scans the commits it added, and
  // the weekly run keeps the whole history clean.
  it('scans each PR, each push to main and the full history weekly with the shared workflow', () => {
    const content = workflow();
    const uncommented = content.replace(/^\s*#.*\n/gm, '');
    expect(uncommented).toMatch(/^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n {2}schedule:/m);
    const found = jobs(content);
    expect(found.get('pr')).toContain('mode: pr');
    expect(found.get('pr')).toContain('base-ref: ${{ github.base_ref }}');
    expect(found.get('push')).toContain("if: github.event_name == 'push'");
    expect(found.get('push')).toContain('mode: push');
    expect(found.get('push')).toContain('before: ${{ github.event.before }}');
    expect(found.get('full')).toContain(
      "if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
    );
    expect(found.get('full')).toContain('mode: full');
    for (const block of found.values()) {
      expect(block).toMatch(/uses: monkilabs\/\.github\/\.github\/workflows\/secret-scan\.yml@[0-9a-f]{40} /);
    }
    expect(permissionsAt(content, 0)).toEqual(['contents: read']);
  });

  // The shared workflow exits 1 when the caller's config is missing, and the
  // scanner refuses to load an allowlist with no check in it ("must contain
  // at least one check"), which would fail every scan just the same.
  it('ships a config that extends the default rules and allowlists nothing', () => {
    const config = read('ci/infisical-scan.toml');
    expect(config).toMatch(/^\[extend\]\nuseDefault = true$/m);
    const live = config
      .split('\n')
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');
    expect(live).not.toMatch(/^\[\[?allowlists?\]\]?/m);
  });
});

describe('templates stay generic', () => {
  const walk = (dir: string): string[] =>
    readdirSync(join(TEMPLATES, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`],
    );
  const textFiles = () =>
    readdirSync(TEMPLATES).flatMap(walk).filter((file) => !readFileSync(join(TEMPLATES, file)).includes(0));

  // Ported from a product repo, where comments name the product, its sibling
  // repos, its tracker and its infrastructure repository. None of that
  // belongs in a scaffolded project.
  it('names no upstream product, sibling repo, tracker id or infrastructure repo', () => {
    const files = textFiles();
    expect(files).toContain('docs/env-vars-management.md');
    expect(files).toContain('nx/.githooks/pre-commit');
    expect(files).toContain('i18n/tolgee/client.ts');
    for (const file of files) {
      expect(read(file), file).not.toMatch(/tinybear|reevo|hospitality-sites|\bMON-\d+|\bLES-\d+|infra factory/i);
    }
  });

  // An ADR number points at a decision record. The scaffold ships its own
  // (docs/architecture/adr-NNNN-*.md), and a number with no such file is one
  // from the upstream repository's records, which the user does not have.
  it('cites only the ADRs the scaffold ships', () => {
    const shipped = new Set(
      readdirSync(join(TEMPLATES, 'docs/architecture')).flatMap((name) => name.match(/^adr-(\d+)-.*\.md$/)?.[1] ?? []),
    );
    expect(shipped).toContain('0001');
    for (const file of textFiles()) {
      for (const [ref, number] of read(file).matchAll(/\bADR-(\d+)/g)) {
        expect(shipped.has(number), `${file}: ${ref}`).toBe(true);
      }
    }
  });
});

// The scaffold is public; the Tolgee server is each app's own, set as a
// repository variable, so the template names none.
describe('templates/ci i18n push', () => {
  const workflow = () => read('ci/workflows/i18n-push.yml');

  it('reads the Tolgee server and project from variables and the key from a secret, never a literal', () => {
    expect(workflow()).toContain('TOLGEE_URL: ${{ vars.TOLGEE_URL }}');
    expect(workflow()).toContain('TOLGEE_PROJECT_ID: ${{ vars.TOLGEE_PROJECT_ID }}');
    expect(workflow()).toContain('TOLGEE_API_KEY: ${{ secrets.TOLGEE_API_KEY }}');
    expect(workflow()).not.toMatch(/https?:\/\//);
  });

  it('runs when en.json changes on main, and queues rather than cancels a push', () => {
    expect(workflow()).toMatch(/^ {2}push:\n {4}branches:\n {6}- main\n {4}paths:\n(?: *#.*\n)* {6}- 'apps\/web\/messages\/en\.json'\n/m);
    expect(workflow()).toMatch(/^concurrency:\n {2}group: i18n-push\n {2}cancel-in-progress: false\n/m);
    expect(workflow()).toContain('run: npx nx run web:i18n-push');
  });
});

describe('templates/ci Dependabot', () => {
  // On a one-number tag (node:24-alpine) with majors held, Dependabot has no
  // newer tag it may propose, and without a digest it compares the tag alone,
  // so the scaffold's docker entry would never open a PR. With tag + digest it
  // moves the digest whenever the tag is rebuilt.
  const DIGEST_REF = /^FROM\s+(?:--platform=\S+\s+)?([^\s@]+:[^\s@]+)@sha256:([0-9a-f]{64})(?:\s|$)/i;
  const fromLines = () =>
    read('ci/Dockerfile')
      .split('\n')
      .filter((line) => /^FROM\s/i.test(line));

  it('pins every FROM in the Dockerfile by tag and digest', () => {
    const lines = fromLines();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => !DIGEST_REF.test(line))).toEqual([]);
  });

  it('pins each image in the Dockerfile to one digest', () => {
    const digests = new Map<string, Set<string>>();
    for (const line of fromLines()) {
      const [, image, digest] = line.match(DIGEST_REF) ?? [];
      if (image) digests.set(image, (digests.get(image) ?? new Set()).add(digest));
    }
    expect([...digests].filter(([, set]) => set.size > 1)).toEqual([]);
  });

  it('points the docker entry at the directory the Dockerfile is written to', () => {
    expect(read('ci/dependabot.yml')).toMatch(/package-ecosystem: docker\n\s+directory: \/apps\/web\n/);
  });

  it('names no labels, so Dependabot applies and creates its defaults', () => {
    // A configured label the repository lacks is dropped without a word, and
    // a new repository has neither `dependencies` nor `ci`.
    expect(read('ci/dependabot.yml')).not.toMatch(/^\s*labels:/m);
  });

  it("has backbone's own Dependabot move the template's digest", () => {
    // Nothing else updates templates/ci/Dockerfile, so without this entry each
    // new project would start on an older base image than the last.
    const own = readFileSync(join(TEMPLATES, '../.github/dependabot.yml'), 'utf8');
    expect(own).toMatch(/package-ecosystem: docker\n\s+directory: \/templates\/ci\n/);
  });
});

/**
 * Whether `docker build` leaves `path` (relative to the context root) out of
 * the context under `patterns`, the lines of a .dockerignore. Follows Docker's
 * rules as far as these patterns need them: comments and blank lines skipped,
 * a leading `/` dropped, `**` across directories, `*` and `?` within one, a
 * pattern that matches a directory takes everything under it, and the last
 * matching pattern wins, so a `!` line re-includes.
 */
function dockerIgnores(patterns: string[], path: string): boolean {
  const toRegExp = (pattern: string) => {
    let source = '';
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '*' && pattern[i + 1] === '*') {
        const slash = pattern[i + 2] === '/';
        source += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else if (c === '*') source += '[^/]*';
      else if (c === '?') source += '[^/]';
      else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${source}$`);
  };
  const segments = path.split('/');
  const selfAndParents = segments.map((_, i) => segments.slice(0, i + 1).join('/'));
  let ignored = false;
  for (const raw of patterns) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const re = toRegExp((negated ? line.slice(1) : line).replace(/^\/+/, ''));
    if (selfAndParents.some((p) => re.test(p))) ignored = !negated;
  }
  return ignored;
}

describe('templates/docs/env-vars-management.md', () => {
  const variant = (overrides: Partial<CliOptions>): string =>
    selectDocBlocks(read('docs/env-vars-management.md'), {
      projectName: 'demo', monorepo: 'nx', framework: 'nextjs', backend: 'convex', cms: 'none',
      testing: 'playwright', deployment: 'dokku', mobile: 'ionic',
      packages: { uiLib: true, emailLib: true, llmLib: true }, payments: 'none', observability: 'none',
      ...overrides,
    } as CliOptions);
  const variants: Array<[string, Partial<CliOptions>]> = [
    ['dokku + convex + mobile', {}],
    ['dokku + supabase', { backend: 'supabase', mobile: 'none' }],
    ['vercel + convex', { deployment: 'vercel' }],
    ['none + prisma', { deployment: 'none', backend: 'prisma', mobile: 'none' }],
    ['cypress + dokku + mobile', { testing: 'cypress' }],
    ['cypress + vercel + mobile', { testing: 'cypress', deployment: 'vercel' }],
  ];

  // The guide says what the generated workflows do, so every action and
  // workflow it names has to be one the scaffold writes.
  it.each(variants)('on %s, names only actions and workflows the templates ship', (_, overrides) => {
    const guide = variant(overrides);
    expect(guide).not.toMatch(/<!--/);
    for (const [, action] of guide.matchAll(/`\.github\/actions\/([\w-]+)`/g)) {
      expect(existsSync(join(TEMPLATES, 'ci/actions', action, 'action.yml')), action).toBe(true);
    }
    for (const [, workflow] of guide.matchAll(/`([\w-]+\.yml)`/g)) {
      expect(existsSync(join(TEMPLATES, 'ci/workflows', workflow)), workflow).toBe(true);
    }
  });

  // Next.js inlines NEXT_PUBLIC_* into server code too, and the Dockerfile
  // sets them in the builder stage only: nothing reads a runtime copy.
  it.each(variants)('on %s, asks for no runtime copy of a build-time value', (_, overrides) => {
    expect(variant(overrides)).not.toMatch(/runtime cop(y|ies) in|keep the runtime/i);
    expect(read('ci/Dockerfile').split('AS runner')[1]).not.toContain('NEXT_PUBLIC_');
  });

  // The seam's actions are monkilabs/.github's, so the guide names each with
  // that repository, and the workflows must call it.
  it.each(variants)('on %s, names only shared actions the seam workflows call', (_, overrides) => {
    const guide = variant(overrides);
    const calls = ['deploy.yml', 'deploy-production.yml', 'rollback-production-web.yml']
      .map((wf) => read(`ci/workflows/${wf}`))
      .join('\n');
    for (const action of ['build-web-image', 'deploy-convex', 'deploy-dokku', 'smoke-check']) {
      if (!guide.includes(`\`${action}\``)) continue;
      expect(guide, action).toMatch(new RegExp(`\`${action}\` action,? \\(?from monkilabs/\\.github`));
      expect(calls, action).toContain(`uses: monkilabs/.github/actions/${action}@`);
    }
  });

  it('describes the Docker build args and the Dokku app on the Dokku seam only', () => {
    expect(variant({})).toContain('the `build-args` of the\n`build-web-image` action (from monkilabs/.github)');
    expect(variant({})).toContain('dokku config:set');
    expect(variant({ deployment: 'vercel' })).not.toMatch(/Dokku|Dockerfile|build-web-image/);
  });

  // Off the Playwright path deploy.yml pushes the code and Dokku builds it on
  // the server: no seam, no signed image, no production workflow.
  it('describes the git push deploy, not the seam, on a Cypress scaffold on Dokku', () => {
    const guide = variant({ testing: 'cypress' });
    expect(guide).not.toMatch(/deploy-production|build-web-image|deploy-dokku|mobile-build|`prepare`|signed|digest/);
    expect(guide).toContain('dokku builder-dockerfile:set <app> dockerfile-path apps/web/Dockerfile');
    expect(guide).toContain("dokku docker-options:add <app> build '--build-arg NEXT_PUBLIC_SITE_URL'");
    expect(guide).toContain('dokku config:set');
  });

  // An env change on Vercel or Netlify reaches only later deploys; on Dokku
  // config:set restarts the app.
  it('says how a server runtime change takes effect on each host', () => {
    const runtime = (overrides: Partial<CliOptions>) =>
      variant(overrides).split('## Server runtime values')[1].split('\n## ')[0];
    for (const deployment of ['vercel', 'netlify'] as const) {
      expect(runtime({ deployment }), deployment).toMatch(/redeploy/);
      expect(runtime({ deployment }), deployment).not.toMatch(/restart/);
    }
    expect(runtime({})).toMatch(/restarts the app/);
    expect(runtime({ testing: 'cypress' })).toMatch(/restarts the app/);
  });

  // The deploy runs `convex deploy` and nothing else on the backend, so a
  // deployed plane's variables are set by hand, with that plane's credentials.
  it('says the deploy sets no Convex variable, and how to set one on a deployed backend', () => {
    const guide = variant({});
    for (const wf of ['ci/workflows/deploy.yml', 'ci/workflows/deploy-production.yml']) {
      expect(jobs(read(wf)).get('deploy-convex'), wf).not.toMatch(/convex env (set|remove)/);
    }
    expect(guide).toContain('sets no variable');
    expect(guide).toContain('npx convex env set --env-file');
    expect(variant({ backend: 'supabase', mobile: 'none' })).not.toMatch(/convex/i);
  });
});

describe('templates/ci .dockerignore', () => {
  const patterns = () => read('ci/dockerignore').split('\n');

  it('reads patterns the way Docker does', () => {
    expect(dockerIgnores(['**/node_modules'], 'node_modules/next/package.json')).toBe(true);
    expect(dockerIgnores(['**/node_modules'], 'apps/web/node_modules/x')).toBe(true);
    expect(dockerIgnores(['.git'], 'apps/web/.git')).toBe(false);
    expect(dockerIgnores(['**/.env*', '!.env.example'], '.env.example')).toBe(false);
    expect(dockerIgnores(['*.md'], 'docs/README.md')).toBe(false);
  });

  // The builder stage runs `COPY . .`: whatever is not ignored lands in it.
  it.each([
    '.env',
    '.env.local',
    '.env.production.local',
    'apps/web/.env.local',
    '.env.d/app-runtime.env',
    '.envrc',
    'node_modules/next/package.json',
    'apps/web/node_modules/.bin/next',
    '.git/config',
    '.nx/cache/terminalOutputs/1',
    '.nx/workspace-data/project-graph.json',
    'dist/apps/web/.next/BUILD_ID',
    'apps/web/dist/index.html',
    'apps/web/.next/cache/fetch-cache/x',
    'apps/web/out/index.html',
    'coverage/apps/web/coverage-summary.json',
    'apps/web/coverage/lcov.info',
    'test-results/.last-run.json',
    'apps/web-e2e/test-results/x.png',
    'playwright-report/index.html',
    '.turbo/cache/x',
    'apps/mobile/ios/App/Podfile.lock',
    'apps/mobile/android/app/build.gradle',
  ])('keeps %s out of the build context', (path) => {
    expect(dockerIgnores(patterns(), path)).toBe(true);
  });

  // Ignoring a file the build reads breaks the image, so check what the
  // Dockerfile copies by name, and the source the web build compiles.
  it('keeps every file the Dockerfile copies and the source the build reads', () => {
    const named = read('ci/Dockerfile')
      .split('\n')
      .filter((line) => /^COPY\s/.test(line) && !/--from=/.test(line))
      .flatMap((line) => line.trim().split(/\s+/).slice(1, -1))
      .filter((src) => src !== '.');
    expect(named).toEqual(['package.json', 'package-lock.json', '.npmrc']);

    const source = [
      'nx.json',
      'tsconfig.base.json',
      'apps/web/project.json',
      'apps/web/next.config.ts',
      'apps/web/src/app/layout.tsx',
      'apps/web/public/.gitkeep',
      'apps/web/messages/en.json',
      'packages/ui/src/index.ts',
      'packages/features/src/auth/useAuth.ts',
      'convex/schema.ts',
      'convex/_generated/api.js',
      'apps/mobile/src/main.tsx',
      'apps/web-e2e/project.json',
    ];
    expect([...named, ...source].filter((path) => dockerIgnores(patterns(), path))).toEqual([]);
  });
});

/**
 * Every `path:` list that carries `.nx/cache`, as actions/cache reads it: one
 * entry per line, trimmed, blanks dropped. A text scan, like
 * scripts/verify-workflow-shells.mjs: there is no YAML parser here, and the
 * shape is unambiguous.
 */
function nxCachePaths(content: string): string[][] {
  const lines = content.split('\n');
  const lists: string[][] = [];
  lines.forEach((line, i) => {
    const key = line.match(/^(\s*)path:\s*(.*?)\s*$/);
    if (!key) return;
    const [, indent, value] = key;
    const entries: string[] = [];
    if (value !== '|') {
      entries.push(value);
    } else {
      for (const next of lines.slice(i + 1)) {
        if (next.trim() === '') continue;
        if (next.length - next.trimStart().length <= indent.length) break;
        entries.push(next.trim());
      }
    }
    if (entries.includes('.nx/cache')) lists.push(entries);
  });
  return lists;
}

describe('templates/ci Nx cache', () => {
  const setupCi = () => read('ci/actions/setup-ci/action.yml');
  const workflows = () =>
    readdirSync(join(TEMPLATES, 'ci/workflows'))
      .filter((f) => f.endsWith('.yml'))
      .map((f) => `ci/workflows/${f}`);
  /**
   * The list monkilabs/.github's setup-nx restores, in its order. Without the
   * index (.nx/workspace-data) every warm run prints "Unrecognized Cache
   * Artifacts" and misses every task whose outputs it has just restored.
   */
  const RESTORED = ['.nx/cache', '.nx/workspace-data'];

  // The restore, the discarded project graph, the adopted index and the
  // NX_CACHE_DIRECTORY pin all live in setup-nx, so a fix to them lands once.
  it('sets up the workspace with the shared setup-nx, pinned, and hands its cache key back', () => {
    const action = setupCi();
    expect(action).toMatch(
      /uses: monkilabs\/\.github\/actions\/setup-nx@[0-9a-f]{40} # monkilabs\/\.github#\d+\n/,
    );
    expect(action).toContain('nx-cache-key-prefix: ${{ inputs.nx-cache-key-prefix }}');
    expect(action).toContain('value: ${{ steps.nx.outputs.nx-cache-key }}');
    // Nothing of its own left to drift from the shared copy.
    expect(nxCachePaths(action)).toEqual([]);
    expect(action).not.toContain('NX_CACHE_DIRECTORY=');
  });

  // actions/cache versions an entry by its path list: a save with any other
  // list writes an entry the restore never matches, and every run starts cold.
  it('saves exactly the path list setup-nx restores, under the key it hands back', () => {
    const saves = workflows().flatMap((wf) => nxCachePaths(read(wf)).map((paths) => ({ wf, paths })));
    expect(saves.length).toBeGreaterThan(0);
    for (const { wf, paths } of saves) {
      expect(paths, `${wf} saves an Nx path list the restore cannot match`).toEqual(RESTORED);
    }
    for (const wf of ['ci/workflows/ci.yml', 'ci/workflows/coverage-baseline.yml']) {
      const content = read(wf);
      expect(content, wf).toContain("if: ${{ !cancelled() && steps.setup.outputs.nx-cache-primary-key != '' }}");
      expect(content, wf).toContain('key: ${{ steps.setup.outputs.nx-cache-primary-key }}');
      expect(content, wf).toMatch(/nx-cache-key-prefix: nx-cache-\S+/);
    }
  });

  // Both are machine-local state. A scaffold that ignores only the cache lets
  // `git add -A` commit the SQLite index and the project graph.
  it('ignores every Nx path CI carries', () => {
    const ignored = read('nx/_gitignore')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const covers = (path: string) =>
      ignored.some((l) => l.replace(/\/$/, '') === path || path.startsWith(l.replace(/\/?$/, '/')));
    for (const path of RESTORED) {
      expect(covers(path), `${path} is not in the scaffold's .gitignore`).toBe(true);
    }
  });
});

describe('templates/backend/convex — local development (MON-784)', () => {
  const project = () =>
    JSON.parse(read('backend/convex/project.json')) as {
      targets: Record<string, { continuous?: boolean; options?: { command?: string } }>;
    };

  it('runs a local backend and regenerates its API through Nx', () => {
    const { targets } = project();
    // `dev` never exits, so Nx must know it is continuous or a dependant waits forever.
    expect(targets.dev).toMatchObject({ continuous: true, options: { command: 'npx convex dev' } });
    expect(targets.codegen?.options?.command).toBe('npx convex codegen');
  });

  // `convex dev` keeps a local deployment's state and data in .convex/:
  // committed, it would carry one developer's database into everyone's.
  it('ignores the local deployment in Nx scaffolds', () => {
    const ignored = read('nx/_gitignore').split('\n').map((l) => l.trim());
    expect(ignored).toContain('.convex/');
  });

  it('gives every user a role, and admins an index to be counted by', () => {
    const schema = read('backend/convex/schema.ts');
    expect(schema).toMatch(/users: defineTable\(\{[^}]*role: v\.optional\(role\)/s);
    expect(schema).toContain(".index('by_role', ['role'])");
  });
});

/** Every `page.tsx` under `dir` (relative to templates/), as a path relative to `dir`. */
function pageFiles(dir: string, sub = ''): string[] {
  return readdirSync(join(TEMPLATES, dir, sub), { withFileTypes: true }).flatMap((entry) => {
    const rel = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return pageFiles(dir, rel);
    return entry.name === 'page.tsx' ? [rel] : [];
  });
}

describe('templates/apps/web routes', () => {
  // proxy.ts sends every path that neither INTERNAL_ROUTES nor NOT_A_PAGE
  // (/api, /_next, a dot) matches through next-intl, which rewrites it to a
  // locale-prefixed one (`/` → `/en` with `localePrefix: 'as-needed'`). A page
  // outside [locale] is reached only when its route is internal; any other
  // answers 404. A page under [locale] on a NOT_A_PAGE path is never rewritten
  // to, so it answers 404 too.
  const proxyRegex = (name: string) => {
    const source = read('apps/web/src/proxy.ts').match(new RegExp(`^const ${name} = \\/(.+)\\/;$`, 'm'))?.[1];
    expect(source, `${name} in proxy.ts`).toBeDefined();
    return new RegExp(source as string);
  };
  const internalRoutes = () => proxyRegex('INTERNAL_ROUTES');
  /** `(auth)/sign-in/page.tsx` → `/sign-in`: route groups add no path segment. */
  const routeOf = (file: string) =>
    '/' + file.split('/').slice(0, -1).filter((segment) => !/^\(.+\)$/.test(segment)).join('/');

  it('reads routes the way Next does', () => {
    expect(routeOf('page.tsx')).toBe('/');
    expect(routeOf('(auth)/sign-in/page.tsx')).toBe('/sign-in');
    expect(internalRoutes().test('/sign-in')).toBe(true);
    expect(internalRoutes().test('/')).toBe(false);
  });

  it('serves the home page under [locale], where next-intl rewrites /', () => {
    expect(read('apps/web/src/i18n/routing.ts')).toMatch(/localePrefix: 'as-needed'/);
    expect(existsSync(join(TEMPLATES, 'apps/web/src/app/[locale]/page.tsx'))).toBe(true);
    expect(read('apps/web/src/app/[locale]/layout.tsx')).toMatch(/if \(!hasLocale\(routing\.locales, locale\)\) \{\n\s+notFound\(\);/);
  });

  it.each(['apps/web/src/app', 'preset/web/src/app'])(
    'puts every page in templates/%s under [locale] or on an internal route',
    (dir) => {
      const pages = pageFiles(dir);
      expect(pages.length).toBeGreaterThan(0);
      const unreachable = pages
        .filter((file) => !file.startsWith('[locale]/'))
        .filter((file) => !internalRoutes().test(routeOf(file)));
      expect(unreachable).toEqual([]);
    },
  );

  it('reads which paths the proxy keeps out of locale routing', () => {
    const notAPage = proxyRegex('NOT_A_PAGE');
    expect(['/api/x', '/api', '/_next/x', '/robots.txt', '/.env'].filter((path) => !notAPage.test(path))).toEqual([]);
    expect(['/', '/api-docs', '/_nextish', '/about/api'].filter((path) => notAPage.test(path))).toEqual([]);
  });

  it('puts no page under [locale] on a path the proxy keeps out of locale routing', () => {
    const localePages = pageFiles('apps/web/src/app').filter((file) => file.startsWith('[locale]/'));
    expect(localePages.length).toBeGreaterThan(0);
    const shadowed = localePages.filter((file) =>
      proxyRegex('NOT_A_PAGE').test(routeOf(file).replace(/^\/\[locale\]/, '') || '/'),
    );
    expect(shadowed).toEqual([]);
  });

  // The proxy gives each request its own CSP nonce, and Next.js puts it on the
  // scripts of a page it renders for that request. A page rendered at build
  // time has none, and the policy blocks its scripts: no hydration.
  it.each(['apps/web/src/app/layout.tsx', 'preset/web/src/app/layout.tsx'])(
    'has the root layout in templates/%s render every page per request',
    (file) => {
      const layout = read(file);
      expect(layout).toContain("import { connection } from 'next/server';");
      expect(layout).toMatch(/export default async function RootLayout\([^)]*\) \{\n(?:\s*\/\/.*\n)*\s*await connection\(\);/);
    },
  );

  // Next's 404 page has a title and an <h1> ("404"), so a smoke test that
  // checks only those passes on a missing home page.
  it('has the e2e smoke check the status and the home page heading', () => {
    const spec = read('apps/web-e2e/src/home.spec.ts');
    expect(spec).toContain("expect(response?.status(), 'status of /').toBe(200);");
    expect(spec).toContain("getByRole('heading', { level: 1, name: '{{projectName}}', exact: true })");
    expect(spec).not.toContain("locator('h1')");
    expect(read('apps/web/src/app/[locale]/page.tsx')).toContain('<h1>{{projectName}}</h1>');
  });
});

// A fresh fullstack scaffold failed its first CI runs (MON-791, found in the
// app-template test repo). These pin the three template bugs behind that.
describe('templates/apps mobile build and web build cache (MON-791)', () => {
  it('points Capacitor webDir at the folder Vite builds into', () => {
    // `cap` runs in apps/mobile, so both paths resolve from there.
    const mobileRoot = '/repo/apps/mobile';
    const webDir = /webDir:\s*'([^']+)'/.exec(read('apps/mobile/capacitor.config.ts'))?.[1];
    const outDir = /outDir:\s*'([^']+)'/.exec(read('apps/mobile/vite.config.ts'))?.[1];
    expect(webDir).toBeDefined();
    expect(outDir).toBeDefined();
    expect(resolve(mobileRoot, webDir!)).toBe(resolve(mobileRoot, outDir!));
  });

  it('ships @capacitor/android, on the same major as @capacitor/core', () => {
    const deps = JSON.parse(read('nx/package.json')).dependencies as Record<string, string>;
    expect(deps['@capacitor/android']).toBeDefined();
    expect(deps['@capacitor/android']).toBe(deps['@capacitor/core']);
  });

  it('caches the .next build the web app is served from', () => {
    const build = JSON.parse(read('apps/web/project.json')).targets.build;
    expect(build.outputs).toEqual(expect.arrayContaining(['{projectRoot}/.next']));
  });

  // An nx:run-commands target caches only the outputs it declares: without
  // this one, a cache hit on `nx build mobile` restores nothing and the
  // workflow uploads an empty bundle.
  // Capacitor reads capacitor.config.ts from the folder it runs in: from the
  // workspace root `npx cap sync` finds no project. It copies what Vite built,
  // so the build runs first.
  it('runs cap sync in the mobile app, after the build it copies', () => {
    const capSync = JSON.parse(read('apps/mobile/project.json')).targets['cap-sync'];
    expect(capSync.options.cwd).toBe('apps/mobile');
    expect(existsSync(join(TEMPLATES, capSync.options.cwd, 'capacitor.config.ts'))).toBe(true);
    expect(capSync.dependsOn).toContain('build');
  });

  it('caches the folder Vite builds the mobile app into', () => {
    const build = JSON.parse(read('apps/mobile/project.json')).targets.build;
    const outDir = /outDir:\s*'([^']+)'/.exec(read('apps/mobile/vite.config.ts'))?.[1];
    expect(build.options.cwd).toBe('apps/mobile');
    expect(build.outputs).toEqual([`{workspaceRoot}/${posix.join(build.options.cwd, outDir!)}`]);
  });
});
