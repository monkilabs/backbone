import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join } from 'node:path';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const OUT_DIR = '/test-output';

import type { CliOptions } from '../../cli/types.js';
function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return { projectName: 'test-app', monorepo: 'turborepo', framework: 'nextjs', backend: 'convex', cms: 'none', testing: 'playwright', deployment: 'none', mobile: 'ionic', packages: { uiLib: true, emailLib: true, llmLib: true }, payments: 'none', observability: 'none', ...overrides };
}

describe('generateGithubActions', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await expect(generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }))).resolves.toBeUndefined();
  });

  it('creates deploy.yml under .github/workflows/', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const destFile = join(OUT_DIR, '.github', 'workflows', 'deploy.yml');
    expect(vol.existsSync(destFile)).toBe(true);
  });

  it('workflow file pins actions/checkout to a SHA', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7');
  });

  it('workflow file pins actions/setup-node to a SHA', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7');
  });

  it('interpolates project name in workflow file', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('my-project');
  });

  it('does not create any other files', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const files = vol.toJSON();
    const outFiles = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
    expect(outFiles).toHaveLength(1);
    expect(outFiles[0]).toBe(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'));
  });

  it('includes Convex deploy step when backend is convex', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('Deploy Convex functions');
    expect(content).toContain('npx convex deploy');
    expect(content).toContain('CONVEX_DEPLOY_KEY');
  });

  it('does NOT include Convex deploy step when backend is supabase', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'supabase', deployment: 'vercel' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).not.toContain('Deploy Convex functions');
    expect(content).not.toContain('npx convex deploy');
    expect(content).not.toContain('CONVEX_DEPLOY_KEY');
  });

  it('does NOT include a deployment step when deployment is none', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex', deployment: 'none' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('npx convex deploy');
    expect(content).not.toContain('Deploy to Dokku');
    expect(content).not.toContain('DOKKU_DEPLOY_SSH_KEY');
  });

  it.each([
    ['supabase', 'none'],
    ['drizzle', 'cloudflare'],
    ['none', 'none'],
  ] as const)('writes no deploy workflow when it would deploy nothing (%s, %s)', async (backend, deployment) => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend, deployment }));
    expect(vol.existsSync(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'))).toBe(false);
  });

  it('includes if-guard for CONVEX_DEPLOY_KEY when backend is convex', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain("if: ${{ secrets.CONVEX_DEPLOY_KEY != '' }}");
  });

  it('includes if-guard for VERCEL_TOKEN when deployment is vercel', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'vercel' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain("if: ${{ secrets.VERCEL_TOKEN != '' }}");
  });

  it('includes if-guard for NETLIFY_AUTH_TOKEN when deployment is netlify', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'netlify' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain("if: ${{ secrets.NETLIFY_AUTH_TOKEN != '' }}");
  });

  it('includes the Dokku git-push step when deployment is dokku', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'dokku' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('Deploy to Dokku');
    expect(content).toContain('DOKKU_DEPLOY_SSH_KEY');
    expect(content).toContain('git push dokku');
  });

  it('includes if-guard for DOKKU_DEPLOY_SSH_KEY when deployment is dokku', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'dokku' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain("if: ${{ secrets.DOKKU_DEPLOY_SSH_KEY != '' }}");
  });

  // Outside the rich path there is no Dockerfile pipeline, so the fallback must
  // never pin a host key off and must refuse an empty known_hosts.
  it('pins the host key on the fallback dokku deploy', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'dokku' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('StrictHostKeyChecking=yes');
    // A shallow clone makes `git push dokku` fail with "shallow update not allowed".
    expect(content).toContain('fetch-depth: 0');
    expect(content).toContain('DOKKU_SSH_KNOWN_HOSTS');
    expect(content).toContain('refusing an unverified deploy channel');
    expect(content).not.toContain('StrictHostKeyChecking=no');
  });

  describe('rich CI pipeline (nx + nextjs + playwright)', () => {
    // The deploy workflows' shape, reduced to what the generator acts on: the
    // plane check, the build and its build args, and the convex-deploy blocks
    // it strips or unwraps.
    const shared = (action: string) => `monkilabs/.github/actions/${action}@9de7a9eabc6a76b2c0de0263cc99e09bfd045269 # v1.2.0`;
    const deployFixture = (name: string, plane: string) =>
      [
        `name: ${name}`,
        `  - name: Verify the ${plane} plane is configured`,
        '    env: DOKKU_SSH_KNOWN_HOSTS',
        `  - uses: ${shared('build-web-image')}`,
        '    with:',
        '      build-args: |',
        '        # >>> convex-deploy',
        '        NEXT_PUBLIC_CONVEX_URL=x',
        '        # <<< convex-deploy',
        '        NEXT_PUBLIC_SITE_URL=x',
        '  # >>> convex-deploy',
        '  deploy-convex:',
        `      - uses: ${shared('deploy-convex')}`,
        '        with:',
        '          convex-deploy-key: x',
        '  # <<< convex-deploy',
        '  deploy:',
        '    needs:',
        '      - build',
        '      # >>> convex-deploy',
        '      - deploy-convex',
        '      # <<< convex-deploy',
        `      - uses: ${shared('deploy-dokku')}`,
        `      - uses: ${shared('smoke-check')}`,
        '',
      ].join('\n');

    const seedCiTemplates = async () => {
      const { join: realJoin, dirname: realDirname, resolve: realResolve } = await import('node:path');
      const { fileURLToPath } = await import('node:url');
      const ciRoot = realResolve(realDirname(fileURLToPath(import.meta.url)), '../../../templates/ci');
      vol.fromJSON({
        [realJoin(ciRoot, 'workflows/ci.yml')]:
          'name: CI\n# nx affected pipeline\n  - run: npm run verify:workflow-shells\n  - uses: ./.github/workflows/e2e.yml\n',
        // Markers inside block scalars too, where a marker line that shipped
        // would be text handed to the action.
        [realJoin(ciRoot, 'workflows/e2e.yml')]: [
          'name: E2E',
          '          machinery: |',
          '            ^scripts/nx-affected\\.ts$',
          '            # >>> convex-e2e',
          '            ^scripts/e2e-[^/]+\\.(sh|mjs)$',
          '            # <<< convex-e2e',
          '          expected-projects: >-',
          '            web-e2e',
          '            # >>> mobile-e2e',
          '            mobile-e2e',
          '            # <<< mobile-e2e',
          '      # >>> convex-e2e',
          '      - run: bash scripts/e2e-backend.sh',
          '      # <<< convex-e2e',
          '      - run: npx nx build web --skip-nx-cache',
          '      # >>> mobile-e2e',
          '      - run: npx nx run mobile-e2e:e2e:ci',
          '      # <<< mobile-e2e',
          '',
        ].join('\n'),
        [realJoin(ciRoot, 'workflows/cache-maintenance.yml')]: 'name: Cache maintenance\n',
        [realJoin(ciRoot, 'workflows/pin-check.yml')]: 'name: Pin check\n',
        [realJoin(ciRoot, 'workflows/translations.yml')]: [
          'name: Translations',
          '    paths:',
          "      - 'apps/web/src/**'",
          '      # >>> packages-source',
          "      - 'packages/**'",
          '      # <<< packages-source',
          '      source-dirs: >-',
          '        apps/web/src',
          '        # >>> packages-source',
          '        packages',
          '        # <<< packages-source',
          '',
        ].join('\n'),
        [realJoin(ciRoot, 'workflows/i18n-push.yml')]: 'name: i18n push (Tolgee)\n',
        [realJoin(ciRoot, 'workflows/coverage-baseline.yml')]: 'name: Coverage Baseline\n',
        [realJoin(ciRoot, 'workflows/tag.yml')]: 'name: Create Release Tag\n',
        [realJoin(ciRoot, 'workflows/secret-scan.yml')]: 'name: Secret Scan\n',
        [realJoin(ciRoot, 'infisical-scan.toml')]: 'title = "{{projectName}}"\n[extend]\nuseDefault = true\n',
        [realJoin(ciRoot, 'workflows/deploy.yml')]: deployFixture('Deploy Staging', 'staging'),
        [realJoin(ciRoot, 'workflows/deploy-production.yml')]: deployFixture('Deploy Production', 'production'),
        [realJoin(ciRoot, 'workflows/rollback-production-web.yml')]: [
          'name: Roll Back Production Web',
          `      - uses: ${shared('deploy-dokku')}`,
          '      # >>> convex-deploy',
          '          convex-url: x',
          '      # <<< convex-deploy',
          '',
        ].join('\n'),
        [realJoin(ciRoot, 'workflows/pr-title.yml')]: 'name: PR Title\n',
        [realJoin(ciRoot, 'scripts/npm-audit-gate.mjs')]: '// npm audit gate\n',
        [realJoin(ciRoot, 'scripts/check-pr-title.mjs')]: '// conventional title check\n',
        [realJoin(ciRoot, 'npm-audit-allowlist.json')]: '{ "advisories": [] }\n',
        [realJoin(ciRoot, 'workflows/mobile-build.yml')]: 'name: Mobile Build\n',
        [realJoin(ciRoot, 'dependabot.yml')]: [
          'version: 2',
          'updates:',
          '  - package-ecosystem: npm',
          '    directory: /',
          "      cronjob: '0 6 {{dependabotDay}} * *'",
          '  # >>> dockerfile',
          '',
          '  - package-ecosystem: docker',
          '    directory: /apps/web',
          "      cronjob: '0 6 {{dependabotDay}} * *'",
          '  # <<< dockerfile',
          '',
        ].join('\n'),
        [realJoin(ciRoot, 'actions/setup-ci/action.yml')]:
          'name: Setup CI environment\nsteps:\n  - run: npm ci\n  # >>> convex-verify\n  - run: test -f convex/_generated/api.d.ts\n  # <<< convex-verify\n',
        [realJoin(ciRoot, 'scripts/verify-workflow-yaml.mjs')]: "import { parseDocument } from 'yaml';\n",
        // The monorepo generator writes this before the GitHub Actions one runs.
        [join(OUT_DIR, 'package.json')]: JSON.stringify({
          name: 'my-project',
          scripts: { 'verify:workflow-shells': 'node scripts/verify-workflow-shells.mjs' },
          devDependencies: { nx: '^22.0.0' },
        }),
      });
    };

    const richOptions = (overrides: Partial<CliOptions> = {}) =>
      makeOptions({ monorepo: 'nx', framework: 'nextjs', testing: 'playwright', ...overrides });

    it('emits ci.yml, tag.yml, dependabot.yml and the setup-ci action', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/ci.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/tag.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, '.github/dependabot.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'renovate.json'))).toBe(false);
      expect(vol.existsSync(join(OUT_DIR, '.github/actions/setup-ci/action.yml'))).toBe(true);
    });

    // ci.yml no longer commits the baseline, so without this workflow the
    // ratchet would never move again.
    it('emits the post-merge coverage-baseline workflow beside ci.yml', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'vercel', mobile: 'none' }));

      const workflow = vol.readFileSync(join(OUT_DIR, '.github/workflows/coverage-baseline.yml'), 'utf8') as string;
      expect(workflow).toContain('Coverage Baseline');
    });

    // The shared scan refuses to run without the repository's own allowlist.
    it('emits the secret scan together with its allowlist', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      expect(vol.readFileSync(join(OUT_DIR, '.github/workflows/secret-scan.yml'), 'utf8')).toContain('Secret Scan');
      const config = vol.readFileSync(join(OUT_DIR, '.infisical-scan.toml'), 'utf8') as string;
      expect(config).toContain('title = "my-project"');
      expect(config).toContain('useDefault = true');
      expect(vol.existsSync(join(OUT_DIR, 'infisical-scan.toml'))).toBe(false);
    });

    // ci.yml runs `npm run verify:workflow-yaml`; without the script, the npm
    // script or the `yaml` package it imports, every PR fails at that step.
    it('installs the workflow-YAML guard with its npm script and its parser', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      expect(vol.readFileSync(join(OUT_DIR, 'scripts/verify-workflow-yaml.mjs'), 'utf8')).toContain("from 'yaml'");
      const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string) as {
        scripts: Record<string, string>;
        devDependencies: Record<string, string>;
      };
      expect(pkg.scripts['verify:workflow-yaml']).toBe('node scripts/verify-workflow-yaml.mjs');
      expect(pkg.devDependencies['yaml']).toMatch(/^\^2\./);
      // Merged into what the monorepo generator wrote, not written over it.
      expect(pkg.scripts['verify:workflow-shells']).toBe('node scripts/verify-workflow-shells.mjs');
      expect(pkg.devDependencies['nx']).toBe('^22.0.0');
    });

    it('fails visibly when there is no package.json to wire the guard into', async () => {
      await seedCiTemplates();
      vol.unlinkSync(join(OUT_DIR, 'package.json'));
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await expect(generateGithubActions('my-project', OUT_DIR, richOptions())).rejects.toThrow(
        /package\.json is missing/,
      );
    });

    // ci.yml runs the audit and pr-title.yml the title check: a workflow whose
    // script is missing fails every PR.
    it('installs the audit gate with its allowlist, and the PR-title check with its script', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'vercel' }));

      expect(vol.readFileSync(join(OUT_DIR, 'scripts/npm-audit-gate.mjs'), 'utf8')).toContain('npm audit gate');
      expect(vol.readFileSync(join(OUT_DIR, 'npm-audit-allowlist.json'), 'utf8')).toContain('"advisories"');
      expect(vol.readFileSync(join(OUT_DIR, '.github/workflows/pr-title.yml'), 'utf8')).toContain('PR Title');
      expect(vol.readFileSync(join(OUT_DIR, 'scripts/check-pr-title.mjs'), 'utf8')).toContain('conventional title');
      // The rollback rides on the Dokku seam only.
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/rollback-production-web.yml'))).toBe(false);
    });

    it('leaves the simple path without the guard or a package.json edit', async () => {
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, makeOptions());
      expect(vol.existsSync(join(OUT_DIR, 'scripts/verify-workflow-yaml.mjs'))).toBe(false);
      expect(vol.existsSync(join(OUT_DIR, 'scripts/npm-audit-gate.mjs'))).toBe(false);
      for (const workflow of ['pr-title.yml', 'e2e.yml', 'cache-maintenance.yml', 'pin-check.yml', 'translations.yml']) {
        expect(vol.existsSync(join(OUT_DIR, '.github/workflows', workflow)), workflow).toBe(false);
      }
      expect(vol.existsSync(join(OUT_DIR, 'package.json'))).toBe(false);
    });

    it('keeps the convex-verify block for convex backends', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ backend: 'convex' }));

      const action = vol.readFileSync(join(OUT_DIR, '.github/actions/setup-ci/action.yml'), 'utf8') as string;
      expect(action).toContain('convex/_generated/api.d.ts');
      expect(action).not.toContain('convex-verify');
    });

    it('strips the convex-verify block for non-convex backends', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ backend: 'supabase' }));

      const action = vol.readFileSync(join(OUT_DIR, '.github/actions/setup-ci/action.yml'), 'utf8') as string;
      expect(action).not.toContain('convex/_generated');
      expect(action).not.toContain('convex-verify');
      expect(action).toContain('npm ci');
    });

    const read = (rel: string) => vol.readFileSync(join(OUT_DIR, rel), 'utf8') as string;

    it('emits the standard callers of the shared monkilabs/.github pieces', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'none', mobile: 'none' }));

      for (const workflow of [
        'ci.yml',
        'e2e.yml',
        'coverage-baseline.yml',
        'cache-maintenance.yml',
        'pin-check.yml',
        'secret-scan.yml',
        'tag.yml',
        'pr-title.yml',
        'deploy.yml',
      ]) {
        expect(vol.existsSync(join(OUT_DIR, '.github/workflows', workflow)), workflow).toBe(true);
      }
      expect(read('.github/workflows/cache-maintenance.yml')).toContain('Cache maintenance');
      expect(read('.github/workflows/pin-check.yml')).toContain('Pin check');
      // One catalog: nothing to compare it with.
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/translations.yml'))).toBe(false);
    });

    it("starts the E2E job's throwaway backend only in a Convex scaffold", async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ backend: 'convex' }));
      const convex = read('.github/workflows/e2e.yml');
      expect(convex).toContain('bash scripts/e2e-backend.sh');
      expect(convex).toContain('^scripts/e2e-[^/]+\\.(sh|mjs)$');
      expect(convex).not.toContain('convex-e2e');

      vol.reset();
      await seedCiTemplates();
      await generateGithubActions('my-project', OUT_DIR, richOptions({ backend: 'supabase' }));
      const e2e = read('.github/workflows/e2e.yml');
      expect(e2e).not.toContain('e2e-backend.sh');
      expect(e2e).not.toContain('scripts/e2e-');
      expect(e2e).not.toContain('convex-e2e');
      expect(e2e).toContain('npx nx build web --skip-nx-cache');
    });

    // The gate fails a pull request when an e2e project has no run step, and
    // when one it expects does not exist.
    it('runs and expects mobile-e2e only in an Ionic scaffold, and ships no marker', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ mobile: 'ionic' }));
      const ionic = read('.github/workflows/e2e.yml');
      expect(ionic).toContain('          expected-projects: >-\n            web-e2e\n            mobile-e2e\n');
      expect(ionic).toContain('npx nx run mobile-e2e:e2e:ci');
      expect(ionic).not.toMatch(/# (>>>|<<<) /);

      vol.reset();
      await seedCiTemplates();
      await generateGithubActions('my-project', OUT_DIR, richOptions({ mobile: 'none' }));
      const web = read('.github/workflows/e2e.yml');
      expect(web).toContain('          expected-projects: >-\n            web-e2e\n');
      expect(web).not.toContain('mobile-e2e');
      expect(web).not.toMatch(/# (>>>|<<<) /);
    });

    const seedCatalogs = (...locales: string[]) => {
      vol.mkdirSync(join(OUT_DIR, 'apps/web/messages'), { recursive: true });
      for (const locale of locales) vol.writeFileSync(join(OUT_DIR, `apps/web/messages/${locale}.json`), '{}\n');
    };

    it('adds the translation check once the web app has a second catalog', async () => {
      await seedCiTemplates();
      seedCatalogs('en', 'cs');
      vol.mkdirSync(join(OUT_DIR, 'packages/ui'), { recursive: true });
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      const workflow = read('.github/workflows/translations.yml');
      expect(workflow).toContain("      - 'packages/**'\n");
      expect(workflow).toContain('      source-dirs: >-\n        apps/web/src\n        packages\n');
      expect(workflow).not.toContain('packages-source');
    });

    // The scan fails on a source directory that does not exist.
    it('leaves packages/ out of the translation scan when the scaffold has none', async () => {
      await seedCiTemplates();
      seedCatalogs('en', 'de');
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      const workflow = read('.github/workflows/translations.yml');
      expect(workflow).not.toContain('packages');
      expect(workflow).toContain('      source-dirs: >-\n        apps/web/src\n');
    });

    it('counts only JSON catalogs', async () => {
      await seedCiTemplates();
      seedCatalogs('en');
      vol.writeFileSync(join(OUT_DIR, 'apps/web/messages/README.md'), 'notes\n');
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/translations.yml'))).toBe(false);
    });

    // The i18n generator writes scripts/tolgee only for an app with more than
    // one language; the push workflow runs its push.ts.
    const seedTolgeeScripts = () => {
      vol.mkdirSync(join(OUT_DIR, 'scripts/tolgee'), { recursive: true });
      vol.writeFileSync(join(OUT_DIR, 'scripts/tolgee/push.ts'), '// push\n');
    };

    it('adds the Tolgee push workflow beside the translation check once the push script exists', async () => {
      await seedCiTemplates();
      seedCatalogs('en', 'cs');
      seedTolgeeScripts();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());
      expect(read('.github/workflows/i18n-push.yml')).toBe('name: i18n push (Tolgee)\n');
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/translations.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/ci.yml'))).toBe(true);
    });

    it('writes no Tolgee push workflow without the push script', async () => {
      await seedCiTemplates();
      seedCatalogs('en', 'cs');
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/i18n-push.yml'))).toBe(false);
    });

    // Languages are an Nx + Next.js feature, whatever the test runner: on
    // Cypress the simple deploy workflow gets the translation pair too.
    it('adds both translation workflows on the simple path, next to deploy.yml only', async () => {
      await seedCiTemplates();
      seedCatalogs('en', 'cs');
      seedTolgeeScripts();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ testing: 'cypress' }));
      expect((vol.readdirSync(join(OUT_DIR, '.github/workflows')) as string[]).sort()).toEqual([
        'deploy.yml',
        'i18n-push.yml',
        'translations.yml',
      ]);
    });

    // The seam's actions are monkilabs/.github's: the workflows call them,
    // and the scaffold carries no copy.
    it('emits the dokku deploy split, calling the shared seam actions, when deployment is dokku', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'dokku' }));

      const staging = vol.readFileSync(join(OUT_DIR, '.github/workflows/deploy.yml'), 'utf8') as string;
      expect(staging).toContain('Deploy Staging');
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/deploy-production.yml'))).toBe(true);
      const rollback = vol.readFileSync(join(OUT_DIR, '.github/workflows/rollback-production-web.yml'), 'utf8') as string;
      expect(rollback).toContain('Roll Back Production Web');
      expect(rollback).toContain('convex-url');
      for (const action of ['build-web-image', 'deploy-convex', 'deploy-dokku', 'smoke-check']) {
        expect(staging, action).toContain(`uses: ${shared(action)}`);
        expect(vol.existsSync(join(OUT_DIR, `.github/actions/${action}`)), action).toBe(false);
      }
      expect(vol.readdirSync(join(OUT_DIR, '.github/actions'))).toEqual(['setup-ci']);
      // Its install + Convex deploy moved to deploy-convex, after the build.
      expect(vol.existsSync(join(OUT_DIR, '.github/actions/prepare-web-build/action.yml'))).toBe(false);
      expect(vol.existsSync(join(OUT_DIR, '.github/actions/deploy-app/action.yml'))).toBe(false);
    });

    // A job calling an action that is not there fails when the workflow loads,
    // so the workflows lose the Convex job, and the deploy job its wait on it.
    it('drops the Convex deploy from the actions AND the workflows on a non-convex backend', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'dokku', backend: 'supabase' }));

      for (const wf of ['deploy.yml', 'deploy-production.yml']) {
        const content = vol.readFileSync(join(OUT_DIR, '.github/workflows/', wf), 'utf8') as string;
        expect(content, wf).not.toContain('deploy-convex');
        expect(content, wf).not.toContain('convex-deploy');
        expect(content, wf).not.toContain('NEXT_PUBLIC_CONVEX_URL');
        expect(content, wf).toContain('      - build\n');
        expect(content, wf).toContain(`uses: ${shared('smoke-check')}`);
      }
      const rollback = vol.readFileSync(join(OUT_DIR, '.github/workflows/rollback-production-web.yml'), 'utf8') as string;
      expect(rollback).not.toContain('convex');
    });

    it('keeps the Convex deploy job on a convex backend', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'dokku', backend: 'convex' }));

      for (const wf of ['deploy.yml', 'deploy-production.yml']) {
        const content = vol.readFileSync(join(OUT_DIR, '.github/workflows/', wf), 'utf8') as string;
        expect(content, wf).toContain(`uses: ${shared('deploy-convex')}`);
        expect(content, wf).toContain('      - deploy-convex\n');
        // The kept blocks lose their markers: inside build-args a marker would
        // be text passed to Docker as a build argument.
        expect(content, wf).toContain('build-args: |\n        NEXT_PUBLIC_CONVEX_URL=x\n        NEXT_PUBLIC_SITE_URL=x\n');
        expect(content, wf).not.toMatch(/# (>>>|<<<) convex-deploy/);
      }
    });

    // NEXT_PUBLIC_* is inlined at build time, so an unset var bakes an empty
    // backend URL into the image and fails in the browser, not in CI.
    it('gates both deploy planes on a fail-closed plane check before the build', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'dokku' }));

      for (const [wf, plane] of [['deploy.yml', 'staging'], ['deploy-production.yml', 'production']] as const) {
        const content = vol.readFileSync(join(OUT_DIR, '.github/workflows/', wf), 'utf8') as string;
        expect(content).toContain(`Verify the ${plane} plane is configured`);
        expect(content).toContain('DOKKU_SSH_KNOWN_HOSTS');
        // The check is worthless if it runs after the thing it guards.
        expect(content.indexOf('plane is configured')).toBeLessThan(
          content.indexOf('actions/build-web-image'),
        );
      }
    });

    // A piped step with no `shell:` runs under `bash -e`, not `bash -eo
    // pipefail`, so it cannot fail when the command does.
    it('runs the workflow-shell guard in the generated CI', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      const ci = vol.readFileSync(join(OUT_DIR, '.github/workflows/ci.yml'), 'utf8') as string;
      expect(ci).toContain('npm run verify:workflow-shells');
    });

    // The shared action checks the pushed image's architecture against its
    // platform input, linux/amd64 unless the workflow overrides it.
    it('builds the image with the shared action, on its default platform', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'dokku' }));

      for (const wf of ['deploy.yml', 'deploy-production.yml']) {
        const content = vol.readFileSync(join(OUT_DIR, '.github/workflows/', wf), 'utf8') as string;
        expect(content, wf).toContain(`uses: ${shared('build-web-image')}`);
        expect(content, wf).not.toContain('platform:');
      }
    });

    // Only the Dokku generator writes apps/web/Dockerfile. A docker entry with
    // no Dockerfile behind it fails every scheduled Dependabot run.
    it.each(['vercel', 'netlify', 'cloudflare', 'none'] as const)(
      'writes no docker Dependabot entry for %s, which has no Dockerfile',
      async (deployment) => {
        await seedCiTemplates();
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment }));

        const { dependabotDay } = await import('../../cli/generators/github-actions.js');
        const config = vol.readFileSync(join(OUT_DIR, '.github/dependabot.yml'), 'utf8') as string;
        expect(config).toBe(
          'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n' +
            `      cronjob: '0 6 ${dependabotDay('my-project')} * *'\n`,
        );
      },
    );

    it('keeps the docker Dependabot entry, without its markers, for dokku', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'dokku' }));

      const config = vol.readFileSync(join(OUT_DIR, '.github/dependabot.yml'), 'utf8') as string;
      expect(config).toContain('  - package-ecosystem: docker\n    directory: /apps/web\n');
      expect(config).not.toContain('dockerfile');
    });

    // The placeholder sits in every entry, the docker one included, so one
    // left behind is a cron Dependabot rejects and the whole file stops working.
    it.each(['dokku', 'vercel'] as const)(
      'fills every Dependabot schedule with the project day on %s',
      async (deployment) => {
        await seedCiTemplates();
        const { generateGithubActions, dependabotDay } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment }));

        const config = vol.readFileSync(join(OUT_DIR, '.github/dependabot.yml'), 'utf8') as string;
        expect(config).not.toContain('{{');
        const days = [...config.matchAll(/cronjob: '0 6 (\d+) \* \*'/g)].map(([, day]) => Number(day));
        const day = dependabotDay('my-project');
        expect(days).toEqual(deployment === 'dokku' ? [day, day] : [day]);
      },
    );

    it('keeps the simple deploy.yml for non-dokku deployments', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'vercel' }));

      const deploy = vol.readFileSync(join(OUT_DIR, '.github/workflows/deploy.yml'), 'utf8') as string;
      expect(deploy).toContain('Deploy to Vercel');
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/deploy-production.yml'))).toBe(false);
    });

    it('adds mobile-build.yml only when ionic is selected', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ mobile: 'ionic' }));
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/mobile-build.yml'))).toBe(true);

      vol.reset();
      await seedCiTemplates();
      await generateGithubActions('my-project', OUT_DIR, richOptions({ mobile: 'none' }));
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/mobile-build.yml'))).toBe(false);
    });
  });

  describe('dependabotDay', () => {
    it('gives a project the same day of the month on every scaffold', async () => {
      const { dependabotDay } = await import('../../cli/generators/github-actions.js');
      expect(dependabotDay('my-project')).toBe(dependabotDay('my-project'));
    });

    it('stays within 1 to 28, so the cron fires in every month', async () => {
      const { dependabotDay } = await import('../../cli/generators/github-actions.js');
      const days = Array.from({ length: 500 }, (_, i) => dependabotDay(`project-${i}`));
      expect(Math.min(...days)).toBe(1);
      expect(Math.max(...days)).toBe(28);
      expect(days.every(Number.isInteger)).toBe(true);
    });

    // The point of the derived day: projects do not all land on one.
    it('spreads different projects over different days', async () => {
      const { dependabotDay } = await import('../../cli/generators/github-actions.js');
      const days = new Set(Array.from({ length: 50 }, (_, i) => dependabotDay(`project-${i}`)));
      expect(days.size).toBeGreaterThan(10);
    });
  });
});
