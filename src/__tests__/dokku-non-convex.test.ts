import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateDokku } from '../cli/generators/dokku.js';
import { generateGithubActions } from '../cli/generators/github-actions.js';
import type { CliOptions } from '../cli/types.js';

/*
 * A Dokku app without Convex has no backend URL to set. The deploy workflows'
 * plane checks and the image build once demanded NEXT_PUBLIC_CONVEX_URL all
 * the same, so a Supabase + Dokku app could never deploy. Generated from the
 * real templates.
 */

const options = (backend: CliOptions['backend']): CliOptions => ({
  projectName: 'app',
  monorepo: 'nx',
  framework: 'nextjs',
  backend,
  cms: 'none',
  testing: 'playwright',
  deployment: 'dokku',
  mobile: 'none',
  packages: { uiLib: true, emailLib: backend === 'convex', llmLib: false },
  payments: 'none',
  observability: 'none',
});

let out: string;
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'backbone-dokku-'));
  // The monorepo generator writes this before the GitHub Actions one runs.
  await writeFile(join(out, 'package.json'), JSON.stringify({ name: 'app', scripts: {}, devDependencies: {} }));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(out, path), 'utf8');

describe('Dokku deploys', () => {
  it('demand no Convex URL on a non-Convex backend', async () => {
    await generateGithubActions('app', out, options('supabase'));

    for (const workflow of ['deploy.yml', 'deploy-production.yml']) {
      const content = await read(`.github/workflows/${workflow}`);
      expect(content, workflow).not.toContain('CONVEX_URL');
      expect(content, workflow).toContain('required=(SITE_URL DOKKU_APP DOKKU_HOST DOKKU_SSH_KNOWN_HOSTS)');
    }
    const build = await read('.github/actions/build-web-image/action.yml');
    expect(build).toMatch(/next-public-convex-url:\n {4}description: [^\n]+\n {4}required: false/);
  });

  // A non-Convex scaffold should not describe a Convex step it does not have.
  it('never mention Convex in a non-Convex app\'s deploy workflows', async () => {
    await generateGithubActions('app', out, options('supabase'));

    for (const workflow of ['deploy.yml', 'deploy-production.yml']) {
      expect(await read(`.github/workflows/${workflow}`), workflow).not.toMatch(/convex/i);
    }
  });

  it('still demand the Convex URL on a Convex backend', async () => {
    await generateGithubActions('app', out, options('convex'));

    for (const workflow of ['deploy.yml', 'deploy-production.yml']) {
      const content = await read(`.github/workflows/${workflow}`);
      expect(content, workflow).toContain('required+=(CONVEX_URL)');
      expect(content, workflow).toContain('next-public-convex-url: ${{ vars.NEXT_PUBLIC_CONVEX_URL }}');
    }
  });
});

/** The `run: |` body of the step named `stepName` in generated YAML, dedented. */
function stepBody(yaml: string, stepName: string): string {
  const lines = yaml.split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (start === -1) throw new Error(`no step named '${stepName}'`);
  const runAt = lines.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
  const indent = lines[runAt].length - lines[runAt].trimStart().length;
  const body: string[] = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.length - line.trimStart().length <= indent) break;
    body.push(line);
  }
  const pad = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return body.map((l) => l.slice(pad)).join('\n');
}

function runBash(script: string, env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script],
      { env: { PATH: process.env['PATH'] ?? '', ...env } },
      (err, stdout, stderr) => {
        done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout}${stderr}` });
      },
    );
  });
}

/*
 * NEXT_PUBLIC_* values are inlined at `next build`, so a Supabase app's image
 * built without its Supabase URL and anon key ships auth pages that throw
 * "Set NEXT_PUBLIC_SUPABASE_URL..." in the browser. The image is built with
 * them, and a plane missing either refuses to build.
 */
describe('Supabase + Dokku deploys', () => {
  const PLANES = [
    ['deploy.yml', 'staging'],
    ['deploy-production.yml', 'production'],
  ] as const;

  it('bake the Supabase URL and anon key into the image', async () => {
    await generateGithubActions('app', out, options('supabase'));
    await generateDokku('app', out, options('supabase'));

    for (const [workflow] of PLANES) {
      const content = await read(`.github/workflows/${workflow}`);
      expect(content, workflow).toContain('next-public-supabase-url: ${{ vars.NEXT_PUBLIC_SUPABASE_URL }}');
      expect(content, workflow).toContain('next-public-supabase-anon-key: ${{ vars.NEXT_PUBLIC_SUPABASE_ANON_KEY }}');
    }
    const build = await read('.github/actions/build-web-image/action.yml');
    expect(build).toContain('NEXT_PUBLIC_SUPABASE_URL=${{ inputs.next-public-supabase-url }}');
    expect(build).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY=${{ inputs.next-public-supabase-anon-key }}');
    const dockerfile = await read('apps/web/Dockerfile');
    expect(dockerfile).toMatch(/^ARG NEXT_PUBLIC_SUPABASE_URL$/m);
    expect(dockerfile).toMatch(/^ARG NEXT_PUBLIC_SUPABASE_ANON_KEY$/m);
    expect(dockerfile).toMatch(/^ENV NEXT_PUBLIC_SUPABASE_URL=\$NEXT_PUBLIC_SUPABASE_URL$/m);
    expect(dockerfile).toMatch(/^ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=\$NEXT_PUBLIC_SUPABASE_ANON_KEY$/m);

    // The markers sit inside a block scalar (build-args), where they would be
    // literal text, so a Supabase scaffold carries none of them.
    for (const file of [
      '.github/workflows/deploy.yml',
      '.github/workflows/deploy-production.yml',
      '.github/actions/build-web-image/action.yml',
      'apps/web/Dockerfile',
    ]) {
      expect(await read(file), file).not.toContain('supabase-deploy');
    }
  });

  it('refuse a plane that lacks the Supabase URL or anon key', async () => {
    await generateGithubActions('app', out, options('supabase'));
    const plane = {
      SITE_URL: 'https://app.example.com',
      DOKKU_APP: 'app-web',
      DOKKU_HOST: 'node.example.com',
      DOKKU_SSH_KNOWN_HOSTS: 'node.example.com ssh-ed25519 AAAA',
      SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_ANON_KEY: 'public-anon-key',
    };
    for (const [workflow, name] of PLANES) {
      const script = stepBody(await read(`.github/workflows/${workflow}`), `Verify the ${name} plane is configured`);
      const ok = await runBash(script, plane);
      expect(ok.code, ok.out).toBe(0);
      for (const missing of ['SUPABASE_URL', 'SUPABASE_ANON_KEY'] as const) {
        const r = await runBash(script, { ...plane, [missing]: '' });
        expect(r.code, `${workflow} without ${missing}`).toBe(1);
        expect(r.out).toContain(`The '${name}' environment is missing: ${missing}`);
      }
    }
  });

  it('pass no Supabase values on a Convex backend', async () => {
    await generateGithubActions('app', out, options('convex'));
    await generateDokku('app', out, options('convex'));

    for (const file of [
      '.github/workflows/deploy.yml',
      '.github/workflows/deploy-production.yml',
      '.github/actions/build-web-image/action.yml',
      'apps/web/Dockerfile',
    ]) {
      expect(await read(file), file).not.toMatch(/supabase/i);
    }
  });
});
