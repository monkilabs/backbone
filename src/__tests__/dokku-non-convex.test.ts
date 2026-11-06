import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
