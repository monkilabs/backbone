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
describe('generateTurborepo', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await expect(generateTurborepo('my-project', OUT_DIR)).resolves.toBeUndefined();
  });

  it('creates turbo.json with tasks key (NOT pipeline)', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await generateTurborepo('my-project', OUT_DIR);

    const turboPath = join(OUT_DIR, 'turbo.json');
    expect(vol.existsSync(turboPath)).toBe(true);
    const turbo = JSON.parse(vol.readFileSync(turboPath, 'utf8') as string);
    expect(turbo).toHaveProperty('tasks');
    expect(turbo).not.toHaveProperty('pipeline');
  });

  it('creates package.json with workspaces including backend/*', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await generateTurborepo('my-project', OUT_DIR);

    const pkgPath = join(OUT_DIR, 'package.json');
    expect(vol.existsSync(pkgPath)).toBe(true);
    const pkg = JSON.parse(vol.readFileSync(pkgPath, 'utf8') as string);
    expect(pkg.workspaces).toContain('backend/*');
  });

  it('creates tsconfig.base.json', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await generateTurborepo('my-project', OUT_DIR);

    expect(vol.existsSync(join(OUT_DIR, 'tsconfig.base.json'))).toBe(true);
  });

  it('creates .gitignore', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await generateTurborepo('my-project', OUT_DIR);

    expect(vol.existsSync(join(OUT_DIR, '.gitignore'))).toBe(true);
    // A local Convex deployment's data (`npx convex dev`) is one developer's.
    expect(String(vol.readFileSync(join(OUT_DIR, '.gitignore'))).split('\n')).toContain('.convex/');
  });

  it('creates stub directories with .gitkeep', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await generateTurborepo('my-project', OUT_DIR);

    expect(vol.existsSync(join(OUT_DIR, 'apps', '.gitkeep'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'packages', '.gitkeep'))).toBe(true);
  });

  it('creates backend/.gitkeep', async () => {
    const { generateTurborepo } = await import('../../cli/generators/turborepo.js');
    await generateTurborepo('my-project', OUT_DIR);

    expect(vol.existsSync(join(OUT_DIR, 'backend', '.gitkeep'))).toBe(true);
  });
});
