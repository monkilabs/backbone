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
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'none',
    mobile: 'none',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'none',
    observability: 'none',
    ...overrides,
  };
}
describe('generatePrisma', () => {
  beforeEach(() => {
    vol.reset();
    // generatePrisma now reads + writes root package.json
    vol.mkdirSync(OUT_DIR, { recursive: true });
    vol.writeFileSync(
      join(OUT_DIR, 'package.json'),
      JSON.stringify({ name: 'my-project', version: '0.0.1', dependencies: {}, devDependencies: {} }, null, 2),
      'utf8',
    );
  });

  it('resolves without throwing', async () => {
    const { generatePrisma } = await import('../../cli/generators/prisma.js');
    await expect(generatePrisma('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates package.json in backend/prisma/', async () => {
    const { generatePrisma } = await import('../../cli/generators/prisma.js');
    await generatePrisma('my-project', OUT_DIR, makeOptions());

    const pkgPath = join(OUT_DIR, 'backend', 'prisma', 'package.json');
    expect(vol.existsSync(pkgPath)).toBe(true);
    const pkg = JSON.parse(vol.readFileSync(pkgPath, 'utf8') as string);
    expect(pkg.name).toBe('@my-project/prisma');
    expect(pkg.dependencies).toHaveProperty('@prisma/client');
  });

  it('creates schema.prisma with User model', async () => {
    const { generatePrisma } = await import('../../cli/generators/prisma.js');
    await generatePrisma('my-project', OUT_DIR, makeOptions());

    const schemaPath = join(OUT_DIR, 'backend', 'prisma', 'schema.prisma');
    expect(vol.existsSync(schemaPath)).toBe(true);
    const content = vol.readFileSync(schemaPath, 'utf8') as string;
    expect(content).toContain('model User');
  });

  it('creates project.json for nx monorepo', async () => {
    const { generatePrisma } = await import('../../cli/generators/prisma.js');
    await generatePrisma('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    const projectJsonPath = join(OUT_DIR, 'backend', 'prisma', 'project.json');
    expect(vol.existsSync(projectJsonPath)).toBe(true);
  });

  it('does NOT create project.json for turborepo monorepo', async () => {
    const { generatePrisma } = await import('../../cli/generators/prisma.js');
    await generatePrisma('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

    const projectJsonPath = join(OUT_DIR, 'backend', 'prisma', 'project.json');
    expect(vol.existsSync(projectJsonPath)).toBe(false);
  });

  it('adds @prisma/client and prisma to root package.json', async () => {
    const { generatePrisma } = await import('../../cli/generators/prisma.js');
    await generatePrisma('my-project', OUT_DIR, makeOptions());
    const rootPkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(rootPkg.dependencies).toHaveProperty('@prisma/client');
    expect(rootPkg.devDependencies).toHaveProperty('prisma');
  });
});
