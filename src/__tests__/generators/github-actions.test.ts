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

describe('generateGithubActions', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await expect(generateGithubActions('my-project', OUT_DIR, 'convex')).resolves.toBeUndefined();
  });

  it('creates deploy.yml under .github/workflows/', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'convex');

    const destFile = join(OUT_DIR, '.github', 'workflows', 'deploy.yml');
    expect(vol.existsSync(destFile)).toBe(true);
  });

  it('workflow file contains actions/checkout@v4', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'convex');

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('actions/checkout@v4');
  });

  it('workflow file contains actions/setup-node@v4', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'convex');

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('actions/setup-node@v4');
  });

  it('interpolates project name in workflow file', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'convex');

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('my-project');
  });

  it('does not create any other files', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'convex');

    const files = vol.toJSON();
    const outFiles = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
    expect(outFiles).toHaveLength(1);
    expect(outFiles[0]).toBe(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'));
  });

  it('includes Convex deploy step when backend is convex', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'convex');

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
    await generateGithubActions('my-project', OUT_DIR, 'supabase');

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).not.toContain('Deploy Convex functions');
    expect(content).not.toContain('npx convex deploy');
    expect(content).not.toContain('CONVEX_DEPLOY_KEY');
  });

  it('always includes Coolify deployment step', async () => {
    const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
    await generateGithubActions('my-project', OUT_DIR, 'supabase');

    const content = vol.readFileSync(
      join(OUT_DIR, '.github', 'workflows', 'deploy.yml'),
      'utf8',
    ) as string;
    expect(content).toContain('Trigger Coolify deployment');
    expect(content).toContain('COOLIFY_WEBHOOK_URL');
  });
});
