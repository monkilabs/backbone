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
    monorepo: 'turborepo',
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

const DOCKERIGNORE = '**/node_modules\n**/.env*\n.git\n';
const HEALTH_ROUTE = "export function GET(): Response {\n  return Response.json({ status: 'ok' });\n}\n";
const HEALTH_TEST = "import { GET } from '../app/api/public-health/route';\n";

async function ciTemplate(rel: string): Promise<string> {
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../../templates/ci', rel);
}

describe('generateDokku', () => {
  beforeEach(async () => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
    vol.fromJSON({
      [await ciTemplate('dockerignore')]: DOCKERIGNORE,
      [await ciTemplate('public-health/route.ts')]: HEALTH_ROUTE,
      [await ciTemplate('public-health/route.test.ts')]: HEALTH_TEST,
    });
  });

  it('resolves without throwing', async () => {
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await expect(generateDokku('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates Dockerfile', async () => {
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'Dockerfile'))).toBe(true);
  });

  it('nx + nextjs gets the hardened Dockerfile at apps/web/Dockerfile', async () => {
    const { join: realJoin, dirname: realDirname, resolve: realResolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const templatesRoot = realResolve(realDirname(fileURLToPath(import.meta.url)), '../../../templates');
    vol.fromJSON({
      [realJoin(templatesRoot, 'ci/Dockerfile')]:
        'FROM --platform=$BUILDPLATFORM node:24-alpine AS deps\nRUN npx nx run web:build\nUSER nextjs\n',
    });

    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    expect(vol.existsSync(join(OUT_DIR, 'Dockerfile'))).toBe(false);
    const content = vol.readFileSync(join(OUT_DIR, 'apps/web/Dockerfile'), 'utf8') as string;
    expect(content).toContain('BUILDPLATFORM');
    expect(content).toContain('USER nextjs');
  });

  // Both Dockerfiles build from the repository root and `COPY . .`, so the
  // ignore file belongs at the root, beside whichever one is written.
  it.each([
    ['nx + nextjs (apps/web/Dockerfile)', { monorepo: 'nx' as const }],
    ['turborepo + nextjs (root Dockerfile)', { monorepo: 'turborepo' as const }],
    ['turborepo + astro (root Dockerfile)', { framework: 'astro' as const }],
  ])('writes .dockerignore at the context root for %s', async (_name, overrides) => {
    vol.fromJSON({ [await ciTemplate('Dockerfile')]: 'FROM node:24-alpine AS deps\n' });
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions(overrides));

    expect(vol.readFileSync(join(OUT_DIR, '.dockerignore'), 'utf8')).toBe(DOCKERIGNORE);
    expect(vol.existsSync(join(OUT_DIR, 'apps/web/.dockerignore'))).toBe(false);
  });

  it('fails visibly when the .dockerignore template is missing', async () => {
    vol.unlinkSync(await ciTemplate('dockerignore'));
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await expect(generateDokku('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
      /\.dockerignore template not found/,
    );
  });

  it('uses turbo build command for turborepo', async () => {
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    expect(content).toContain('npx turbo build --filter=web');
  });

  it('uses Next.js standalone paths for nextjs framework', async () => {
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    expect(content).toContain('.next/standalone');
    expect(content).toContain('apps/web/server.js');
  });

  it('uses static serve for astro framework', async () => {
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    expect(content).toContain('apps/web/dist');
    expect(content).not.toContain('.next');
  });

  it('has consistent standalone paths in Next.js Dockerfile', async () => {
    const { generateDokku } = await import('../../cli/generators/dokku.js');
    await generateDokku('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    // Standalone output is copied to /app (WORKDIR), preserving monorepo structure
    expect(content).toContain('COPY --from=builder /app/apps/web/.next/standalone ./');
    expect(content).toContain('COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static');
    expect(content).toContain('COPY --from=builder /app/apps/web/public ./apps/web/public');
    expect(content).toContain('CMD ["node", "apps/web/server.js"]');
  });

  // The deploy workflows' smoke check fails a deploy unless /api/public-health
  // answers "status":"ok"; they are written for Nx + Next.js + Playwright only.
  describe('the health route the smoke check probes', () => {
    const route = join(OUT_DIR, 'apps/web/src/app/api/public-health/route.ts');
    const test = join(OUT_DIR, 'apps/web/src/__tests__/public-health.test.ts');
    const generate = async (overrides: Partial<CliOptions>) => {
      vol.fromJSON({ [await ciTemplate('Dockerfile')]: 'FROM node:24-alpine AS deps\n' });
      const { generateDokku } = await import('../../cli/generators/dokku.js');
      await generateDokku('my-project', OUT_DIR, makeOptions(overrides));
    };

    it('is written with its test beside the deploy workflows', async () => {
      await generate({ monorepo: 'nx' });
      expect(vol.readFileSync(route, 'utf8')).toBe(HEALTH_ROUTE);
      expect(vol.readFileSync(test, 'utf8')).toBe(HEALTH_TEST);
    });

    it.each([
      ['Cypress, whose deploy is a git push with no smoke check', { monorepo: 'nx' as const, testing: 'cypress' as const }],
      ['Turborepo', { monorepo: 'turborepo' as const }],
    ])('is not written on %s', async (_name, overrides) => {
      await generate(overrides);
      expect(vol.existsSync(route)).toBe(false);
      expect(vol.existsSync(test)).toBe(false);
    });

    it('fails visibly when its template is missing', async () => {
      vol.unlinkSync(await ciTemplate('public-health/route.ts'));
      await expect(generate({ monorepo: 'nx' })).rejects.toThrow(/public-health template not found/);
    });
  });
});
