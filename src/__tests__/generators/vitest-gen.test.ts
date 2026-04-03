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

describe('generateVitest', () => {
  beforeEach(() => {
    vol.reset();
    vol.fromJSON({ [join(OUT_DIR, '.keep')]: '' });
  });

  it('resolves without throwing', async () => {
    const { generateVitest } = await import('../../cli/generators/vitest.js');
    await expect(generateVitest('my-project', OUT_DIR)).resolves.toBeUndefined();
  });

  it('creates vitest.config.ts', async () => {
    const { generateVitest } = await import('../../cli/generators/vitest.js');
    await generateVitest('my-project', OUT_DIR);

    expect(vol.existsSync(join(OUT_DIR, 'vitest.config.ts'))).toBe(true);
  });

  it('vitest config includes test patterns', async () => {
    const { generateVitest } = await import('../../cli/generators/vitest.js');
    await generateVitest('my-project', OUT_DIR);

    const content = vol.readFileSync(join(OUT_DIR, 'vitest.config.ts'), 'utf8') as string;
    expect(content).toContain('include');
  });

  it('creates vitest.workspace.ts', async () => {
    const { generateVitest } = await import('../../cli/generators/vitest.js');
    await generateVitest('my-project', OUT_DIR);

    expect(vol.existsSync(join(OUT_DIR, 'vitest.workspace.ts'))).toBe(true);
  });

  it('workspace includes apps and packages globs', async () => {
    const { generateVitest } = await import('../../cli/generators/vitest.js');
    await generateVitest('my-project', OUT_DIR);

    const content = vol.readFileSync(join(OUT_DIR, 'vitest.workspace.ts'), 'utf8') as string;
    expect(content).toContain('apps/');
    expect(content).toContain('packages/');
  });

  it('workspace includes backend glob', async () => {
    const { generateVitest } = await import('../../cli/generators/vitest.js');
    await generateVitest('my-project', OUT_DIR);

    const content = vol.readFileSync(join(OUT_DIR, 'vitest.workspace.ts'), 'utf8') as string;
    expect(content).toContain('backend/*/vitest.config.ts');
  });
});
