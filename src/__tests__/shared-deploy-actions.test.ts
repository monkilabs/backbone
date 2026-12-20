import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDokku } from '../cli/generators/dokku.js';
import { forDeployBackend, generateGithubActions } from '../cli/generators/github-actions.js';
import type { CliOptions } from '../cli/types.js';

/*
 * The deploy workflows build, deploy Convex, deploy to Dokku and smoke-check
 * with the shared actions of monkilabs/.github. Their steps are tested there
 * (its tests/), so these hold what the templates pass them: one pinned commit,
 * inputs that commit's actions declare, and the values that must agree with
 * each other across the jobs. The generated repo's verify-workflow-yaml checks
 * the inputs of local actions only, so nothing else checks these calls.
 */

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const read = (rel: string) => readFileSync(join(TEMPLATES, rel), 'utf8');

/** The commit the templates pin, and the release it is. */
const PIN = '9de7a9eabc6a76b2c0de0263cc99e09bfd045269';
const PIN_VERSION = 'v1.2.0';

/**
 * The inputs each action declares at PIN, from its action.yml. Moving the pin
 * means reading the actions at the new commit and updating this table: a
 * misspelled input reaches a composite action only as a warning, and one it no
 * longer reads is dropped without a word.
 */
const INTERFACE = {
  'build-web-image': {
    required: ['image-repo', 'cache-scope', 'tags', 'ghcr-username', 'ghcr-token'],
    optional: ['platform', 'shared-cache-scope', 'build-args', 'file', 'context', 'sign'],
  },
  'deploy-convex': {
    required: [],
    optional: [
      'convex-self-hosted-url',
      'convex-self-hosted-admin-key',
      'convex-deploy-key',
      'attempt-timeout-seconds',
      'plane',
      'convex-url',
      'convex-instance-name',
    ],
  },
  'deploy-dokku': {
    required: ['image', 'app', 'host', 'ssh-private-key', 'ssh-known-hosts', 'cosign-identity-regexp'],
    optional: [
      'access-client-id',
      'access-client-secret',
      'cosign-oidc-issuer',
      'registry',
      'registry-username',
      'registry-password',
    ],
  },
  'smoke-check': {
    required: ['site-url'],
    optional: ['convex-url', 'convex-query', 'site-url-query', 'convex-checks', 'attempts', 'delay'],
  },
} as const;
type SharedAction = keyof typeof INTERFACE;
const SHARED = Object.keys(INTERFACE) as SharedAction[];

/** What each call passes on a Convex backend; another backend drops the Convex inputs. */
const PASSED: Record<SharedAction, string[]> = {
  'build-web-image': ['image-repo', 'cache-scope', 'tags', 'ghcr-username', 'ghcr-token', 'build-args'],
  'deploy-convex': [
    'plane',
    'convex-url',
    'convex-deploy-key',
    'convex-self-hosted-url',
    'convex-self-hosted-admin-key',
    'convex-instance-name',
  ],
  'deploy-dokku': [
    'image',
    'app',
    'host',
    'ssh-private-key',
    'ssh-known-hosts',
    'cosign-identity-regexp',
    'registry-username',
    'registry-password',
    'access-client-id',
    'access-client-secret',
  ],
  'smoke-check': ['site-url', 'convex-url', 'convex-query'],
};

const WORKFLOWS = ['deploy.yml', 'deploy-production.yml', 'rollback-production-web.yml'] as const;
const DEPLOYS = [
  ['deploy.yml', 'staging'],
  ['deploy-production.yml', 'production'],
] as const;
const BACKENDS = ['convex', 'supabase', 'prisma'] as const;

/** A workflow as the generator writes it for `backend`. */
const workflow = (file: string, backend: CliOptions['backend']) =>
  forDeployBackend(read(`ci/workflows/${file}`), backend);

interface Step {
  job: string;
  name: string;
  uses: string;
  /** The `with:` inputs; a block scalar's value is its lines, dedented. */
  inputs: Record<string, string>;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/**
 * Every step of every job, read as text like the other template tests: the
 * workflows are hand-formatted, with jobs at two spaces, steps at six and
 * their keys at eight.
 */
function steps(content: string): Step[] {
  const lines = content.split('\n');
  const out: Step[] = [];
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  let job = '';
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const jobKey = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (jobKey) job = jobKey[1];
    const step = line.match(/^ {6}- name: (.*)$/);
    if (!step) continue;
    const body: string[] = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== '' && indentOf(next) <= 6) break;
      body.push(next);
    }
    const uses = body.find((l) => /^ {8}uses: /.test(l))?.trim().slice('uses: '.length) ?? '';
    const inputs: Record<string, string> = {};
    const withAt = body.findIndex((l) => /^ {8}with:\s*$/.test(l));
    if (withAt !== -1) {
      for (let k = withAt + 1; k < body.length; k++) {
        const entry = body[k];
        if (entry.trim() !== '' && indentOf(entry) <= 8) break;
        const m = entry.match(/^ {10}([a-z][a-z0-9-]*): ?(.*)$/);
        if (!m) continue;
        if (m[2] === '|') {
          const block: string[] = [];
          for (const more of body.slice(k + 1)) {
            if (more.trim() !== '' && indentOf(more) <= 10) break;
            block.push(more.slice(12));
          }
          while (block.length > 0 && block[block.length - 1].trim() === '') block.pop();
          inputs[m[1]] = block.join('\n');
        } else {
          inputs[m[1]] = m[2];
        }
      }
    }
    out.push({ job, name: step[1], uses, inputs });
  }
  return out;
}

const SHARED_USES = /^monkilabs\/\.github\/actions\/([\w-]+)@(\S+)(?: # (.*))?$/;
const actionOf = (s: Step): SharedAction | undefined => {
  const m = s.uses.match(SHARED_USES);
  return m && (SHARED as string[]).includes(m[1]) ? (m[1] as SharedAction) : undefined;
};
const sharedSteps = (content: string) =>
  steps(content).flatMap((s) => {
    const action = actionOf(s);
    return action ? [{ ...s, action }] : [];
  });
const call = (content: string, action: SharedAction, job?: string) => {
  const found = sharedSteps(content).filter((s) => s.action === action && (job === undefined || s.job === job));
  expect(found, `${action} calls`).toHaveLength(1);
  return found[0];
};

/** The `NAME=value` lines of the image build's build-args, as a map. */
function buildArgs(content: string): Map<string, string> {
  const lines = call(content, 'build-web-image').inputs['build-args'].split('\n').filter((l) => l.trim());
  return new Map(lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
}

describe('the deploy seam on the shared actions', () => {
  it('has no local copy of a shared action, and no template calls one', () => {
    for (const action of SHARED) {
      expect(existsSync(join(TEMPLATES, 'ci/actions', action)), action).toBe(false);
    }
    expect(readdirSync(join(TEMPLATES, 'ci/actions'))).toEqual(['setup-ci']);
    for (const file of WORKFLOWS) {
      expect(read(`ci/workflows/${file}`), file).not.toMatch(
        /uses: \.\/\.github\/actions\/(build-web-image|deploy-convex|deploy-dokku|smoke-check)\b/,
      );
    }
  });

  it('pins every call to one full commit SHA, with its release in the comment', () => {
    const calls = WORKFLOWS.flatMap((file) => steps(read(`ci/workflows/${file}`)))
      .map((s) => s.uses)
      .filter((uses) => uses.startsWith('monkilabs/.github/actions/'));
    // Staging and production call all four, the rollback deploy-dokku and smoke-check.
    expect(calls).toHaveLength(4 + 4 + 2);
    for (const uses of calls) {
      expect(uses).toMatch(SHARED_USES);
      const [, , sha, comment] = uses.match(SHARED_USES) ?? [];
      expect(sha, uses).toBe(PIN);
      expect(comment, uses).toBe(PIN_VERSION);
    }
  });

  it.each(BACKENDS)('passes, on a %s backend, only inputs the actions declare and every one they require', (backend) => {
    for (const file of WORKFLOWS) {
      for (const s of sharedSteps(workflow(file, backend))) {
        const passed = Object.keys(s.inputs);
        const { required, optional } = INTERFACE[s.action];
        const declared: readonly string[] = [...required, ...optional];
        expect(passed.filter((input) => !declared.includes(input)), `${file} ${s.action}: undeclared`).toEqual([]);
        expect(required.filter((input) => !passed.includes(input)), `${file} ${s.action}: missing`).toEqual([]);
        const expected = PASSED[s.action].filter(
          (input) => backend === 'convex' || !(s.action === 'smoke-check' && input.startsWith('convex-')),
        );
        expect(passed.sort(), `${file} ${s.action}`).toEqual([...expected].sort());
      }
    }
  });

  it('drops the Convex deploy and every Convex input off a Convex backend', () => {
    for (const backend of ['supabase', 'prisma'] as const) {
      for (const file of WORKFLOWS) {
        const content = workflow(file, backend);
        expect(sharedSteps(content).map((s) => s.action), `${file} (${backend})`).not.toContain('deploy-convex');
        expect(content, `${file} (${backend})`).not.toMatch(/convex/i);
      }
    }
  });
});

describe('the image build', () => {
  /** Every `ARG NEXT_PUBLIC_*` of the Dockerfile the Dokku generator writes for `backend`. */
  const dockerArgs = (backend: CliOptions['backend']) =>
    [...forDeployBackend(read('ci/Dockerfile'), backend).matchAll(/^ARG (NEXT_PUBLIC_[A-Z_]+)$/gm)].map((m) => m[1]);

  // The Dockerfile declares the Convex URL on every backend; off Convex it is
  // left unset and the build sees it empty, as it did when the build action
  // was passed an empty value for it.
  it.each(BACKENDS)('passes, on a %s backend, every NEXT_PUBLIC_* ARG the Dockerfile reads, from the plane', (backend) => {
    const expected = dockerArgs(backend).filter((arg) => backend === 'convex' || arg !== 'NEXT_PUBLIC_CONVEX_URL');
    for (const [file] of DEPLOYS) {
      const args = buildArgs(workflow(file, backend));
      expect([...args.keys()].sort(), file).toEqual([...expected].sort());
      for (const [name, value] of args) expect(value, `${file} ${name}`).toBe(`\${{ vars.${name} }}`);
    }
  });

  // A marker inside the block scalar is text, which Docker would get as a
  // build argument named `# >>> convex-deploy`.
  it.each(BACKENDS)('leaves no strip marker in the build args on a %s backend', (backend) => {
    for (const [file] of DEPLOYS) {
      const content = workflow(file, backend);
      expect(call(content, 'build-web-image').inputs['build-args'], file).not.toContain('#');
      expect(content, file).not.toMatch(/# (>>>|<<<) /);
    }
  });

  it('caches per plane, reads staging from production, and signs', () => {
    for (const [file, plane] of DEPLOYS) {
      const build = call(read(`ci/workflows/${file}`), 'build-web-image');
      expect(build.job, file).toBe('build');
      expect(build.inputs['cache-scope'], file).toBe(plane);
      // The defaults: shared-cache-scope `staging`, sign `true`, and the
      // Dockerfile the Dokku generator writes.
      for (const input of ['shared-cache-scope', 'sign', 'file', 'context', 'platform']) {
        expect(build.inputs, `${file} ${input}`).not.toHaveProperty(input);
      }
    }
  });
});

describe('the Convex deploy', () => {
  it('installs the dependencies itself, since the action runs the convex package from node_modules', () => {
    for (const [file] of DEPLOYS) {
      const job = steps(read(`ci/workflows/${file}`)).filter((s) => s.job === 'deploy-convex');
      const at = job.findIndex((s) => actionOf(s) === 'deploy-convex');
      expect(at, file).toBeGreaterThan(-1);
      expect(job.slice(0, at).map((s) => s.name), file).toEqual([
        file === 'deploy.yml' ? 'Checkout' : 'Checkout the resolved SHA',
        'Setup Node.js',
        'Cache node_modules',
        'Install dependencies',
      ]);
      expect(job[1].inputs['node-version'], file).toBe('24');
      // The key setup-nx computes for Node 24 with dependency-cache
      // node-modules (runner, Node major, lockfile), so a deploy restores what
      // CI on main saved.
      expect(job[2].inputs['key'], file).toBe(
        "node-modules-${{ runner.os }}-${{ runner.arch }}-node24-${{ hashFiles('package-lock.json') }}",
      );
      const setupCi = read('ci/actions/setup-ci/action.yml');
      expect(setupCi).toContain('node-version: 24\n');
      expect(setupCi).toContain('dependency-cache: node-modules\n');
    }
  });

  // With `plane`, the action proves the credentials, the deploy URL and the
  // URL the image was built with name one deployment of that plane.
  it("checks the credentials against the job's plane and the URL the image was built with", () => {
    for (const [file, plane] of DEPLOYS) {
      const content = read(`ci/workflows/${file}`);
      const convex = call(content, 'deploy-convex', 'deploy-convex');
      expect(convex.inputs['plane'], file).toBe(plane);
      expect(content, file).toContain(`  deploy-convex:\n    name: Deploy Convex\n    needs: `);
      expect(convex.inputs['convex-url'], file).toBe(buildArgs(workflow(file, 'convex')).get('NEXT_PUBLIC_CONVEX_URL'));
      // The action's ten minutes per attempt.
      expect(convex.inputs, file).not.toHaveProperty('attempt-timeout-seconds');
    }
  });
});

describe('the Dokku deploy and the smoke check', () => {
  it('deploy by digest and probe after the flip, in the same job, on an x64 runner', () => {
    for (const file of WORKFLOWS) {
      const content = read(`ci/workflows/${file}`);
      const dokku = call(content, 'deploy-dokku');
      expect(dokku.inputs['image'], file).toMatch(
        /^\$\{\{ env\.REGISTRY \}\}\/\$\{\{ env\.IMAGE_NAME \}\}@\$\{\{ (needs\.build|steps\.image)\.outputs\.digest \}\}$/,
      );
      const job = steps(content).filter((s) => s.job === dokku.job);
      const at = (action: SharedAction) => job.findIndex((s) => actionOf(s) === action);
      expect(at('smoke-check'), file).toBeGreaterThan(at('deploy-dokku'));
      // The action's cloudflared binary, for the Access tunnel, is x86-64.
      const block = content.slice(content.indexOf(`\n  ${dokku.job}:\n`));
      expect(block.match(/\n {4}runs-on: (\S+)/)?.[1], file).toBe('ubuntu-24.04');
    }
  });

  it('runs those jobs without a checkout or a token scope, since neither action reads the repository', () => {
    for (const file of WORKFLOWS) {
      const content = read(`ci/workflows/${file}`);
      const { job } = call(content, 'deploy-dokku');
      expect(steps(content).filter((s) => s.job === job && s.uses.startsWith('actions/checkout@')), file).toEqual([]);
      const block = content.slice(content.indexOf(`\n  ${job}:\n`));
      expect(block.match(/\n {4}permissions: (.*)\n/)?.[1], file).toBe('{}');
    }
  });

  it.each(BACKENDS)('probes, on a %s backend, the site the image was built for', (backend) => {
    for (const [file] of DEPLOYS) {
      const content = workflow(file, backend);
      const smoke = call(content, 'smoke-check');
      const args = buildArgs(content);
      expect(smoke.inputs['site-url'], file).toBe(args.get('NEXT_PUBLIC_SITE_URL'));
      if (backend === 'convex') {
        expect(smoke.inputs['convex-url'], file).toBe(args.get('NEXT_PUBLIC_CONVEX_URL'));
        expect(smoke.inputs['convex-query'], file).toBe('userSettings:getSettings');
      }
    }
    const rollback = call(workflow('rollback-production-web.yml', backend), 'smoke-check');
    expect(rollback.inputs['site-url']).toBe('${{ vars.NEXT_PUBLIC_SITE_URL }}');
  });
});

/*
 * The smoke check fails a deploy unless /api/public-health answers a body
 * with "status":"ok". The route ships with the seam, and its own test with it.
 */
describe('the health route the smoke check probes', () => {
  it('answers "status":"ok"', async () => {
    const { GET } = (await import('../../templates/ci/public-health/route.js')) as { GET: () => Response };
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"status":"ok"');
  });

  let out: string;
  beforeAll(async () => {
    out = await mkdtemp(join(tmpdir(), 'backbone-seam-'));
  });
  afterAll(async () => {
    await rm(out, { recursive: true, force: true });
  });

  it.each(['convex', 'supabase'] as const)('is written with the workflows that probe it, on a %s backend', async (backend) => {
    const dir = await mkdtemp(join(out, `${backend}-`));
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'app', scripts: {}, devDependencies: {} }));
    const options: CliOptions = {
      projectName: 'app', monorepo: 'nx', framework: 'nextjs', backend, cms: 'none', testing: 'playwright',
      deployment: 'dokku', mobile: 'none', packages: { uiLib: true, emailLib: false, llmLib: false },
      payments: 'none', observability: 'none',
    };
    await generateDokku('app', dir, options);
    await generateGithubActions('app', dir, options);

    expect(readFileSync(join(dir, 'apps/web/src/app/api/public-health/route.ts'), 'utf8')).toBe(
      read('ci/public-health/route.ts'),
    );
    expect(readFileSync(join(dir, 'apps/web/src/__tests__/public-health.test.ts'), 'utf8')).toContain(
      "from '../app/api/public-health/route'",
    );
    expect(readdirSync(join(dir, '.github/actions'))).toEqual(['setup-ci']);
    expect(readFileSync(join(dir, '.github/workflows/deploy.yml'), 'utf8')).toContain(
      `uses: monkilabs/.github/actions/smoke-check@${PIN} # ${PIN_VERSION}`,
    );
  });
});
