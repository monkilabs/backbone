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

  it('workflow file contains actions/checkout@v4', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('actions/checkout@v4');
  });

  it('workflow file contains actions/setup-node@v4', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'convex' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('actions/setup-node@v4');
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
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'supabase' }));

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
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ backend: 'supabase', deployment: 'none' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).not.toContain('Trigger Coolify deployment');
    expect(content).not.toContain('COOLIFY_WEBHOOK_URL');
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

  it('includes Coolify webhook step when deployment is coolify', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'coolify' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('Trigger Coolify deployment');
    expect(content).toContain('COOLIFY_WEBHOOK_URL');
  });

  it('includes if-guard for COOLIFY_WEBHOOK_URL when deployment is coolify', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, makeOptions({ deployment: 'coolify' }));

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain("if: ${{ secrets.COOLIFY_WEBHOOK_URL != '' }}");
  });

  describe('rich CI pipeline (nx + nextjs + playwright)', () => {
    const seedCiTemplates = async () => {
      const { join: realJoin, dirname: realDirname, resolve: realResolve } = await import('node:path');
      const { fileURLToPath } = await import('node:url');
      const ciRoot = realResolve(realDirname(fileURLToPath(import.meta.url)), '../../../templates/ci');
      vol.fromJSON({
        [realJoin(ciRoot, 'workflows/ci.yml')]: 'name: CI\n# nx affected pipeline\n',
        [realJoin(ciRoot, 'workflows/tag.yml')]: 'name: Create Release Tag\n',
        [realJoin(ciRoot, 'workflows/deploy.yml')]: 'name: Deploy Staging\n',
        [realJoin(ciRoot, 'workflows/deploy-production.yml')]: 'name: Deploy Production\n',
        [realJoin(ciRoot, 'workflows/mobile-build.yml')]: 'name: Mobile Build\n',
        [realJoin(ciRoot, 'renovate.json')]: '{"extends":["config:recommended"]}\n',
        [realJoin(ciRoot, 'actions/setup-ci/action.yml')]:
          'name: Setup CI environment\nsteps:\n  - run: npm ci\n  # >>> convex-verify\n  - run: test -f convex/_generated/api.d.ts\n  # <<< convex-verify\n',
        [realJoin(ciRoot, 'actions/deploy-app/action.yml')]: 'name: Deploy app\n',
      });
    };

    const richOptions = (overrides: Partial<CliOptions> = {}) =>
      makeOptions({ monorepo: 'nx', framework: 'nextjs', testing: 'playwright', ...overrides });

    it('emits ci.yml, tag.yml, renovate.json and the setup-ci action', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions());

      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/ci.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/tag.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, 'renovate.json'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, '.github/actions/setup-ci/action.yml'))).toBe(true);
    });

    it('keeps the convex-verify block for convex backends', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ backend: 'convex' }));

      const action = vol.readFileSync(join(OUT_DIR, '.github/actions/setup-ci/action.yml'), 'utf8') as string;
      expect(action).toContain('convex/_generated/api.d.ts');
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

    it('emits the coolify deploy split + deploy-app action when deployment is coolify', async () => {
      await seedCiTemplates();
      const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
      await generateGithubActions('my-project', OUT_DIR, richOptions({ deployment: 'coolify' }));

      const staging = vol.readFileSync(join(OUT_DIR, '.github/workflows/deploy.yml'), 'utf8') as string;
      expect(staging).toContain('Deploy Staging');
      expect(vol.existsSync(join(OUT_DIR, '.github/workflows/deploy-production.yml'))).toBe(true);
      expect(vol.existsSync(join(OUT_DIR, '.github/actions/deploy-app/action.yml'))).toBe(true);
    });

    it('keeps the simple deploy.yml for non-coolify deployments', async () => {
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
});
