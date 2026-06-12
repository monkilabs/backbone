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

describe('generateCoolify', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
  });

  it('resolves without throwing', async () => {
    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await expect(generateCoolify('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates Dockerfile', async () => {
    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await generateCoolify('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'Dockerfile'))).toBe(true);
  });

  it('nx + nextjs gets the hardened Dockerfile at apps/web/Dockerfile', async () => {
    const { join: realJoin, dirname: realDirname, resolve: realResolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const templatesRoot = realResolve(realDirname(fileURLToPath(import.meta.url)), '../../../templates');
    vol.fromJSON({
      [realJoin(templatesRoot, 'ci/Dockerfile')]:
        'FROM --platform=$BUILDPLATFORM node:22-alpine AS deps\nRUN npx nx run web:build\nUSER nextjs\n',
    });

    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await generateCoolify('my-project', OUT_DIR, makeOptions({ monorepo: 'nx' }));

    expect(vol.existsSync(join(OUT_DIR, 'Dockerfile'))).toBe(false);
    const content = vol.readFileSync(join(OUT_DIR, 'apps/web/Dockerfile'), 'utf8') as string;
    expect(content).toContain('BUILDPLATFORM');
    expect(content).toContain('USER nextjs');
  });

  it('uses turbo build command for turborepo', async () => {
    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await generateCoolify('my-project', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    expect(content).toContain('npx turbo build --filter=web');
  });

  it('uses Next.js standalone paths for nextjs framework', async () => {
    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await generateCoolify('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    expect(content).toContain('.next/standalone');
    expect(content).toContain('apps/web/server.js');
  });

  it('uses static serve for astro framework', async () => {
    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await generateCoolify('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    expect(content).toContain('apps/web/dist');
    expect(content).not.toContain('.next');
  });

  it('has consistent standalone paths in Next.js Dockerfile', async () => {
    const { generateCoolify } = await import('../../cli/generators/coolify.js');
    await generateCoolify('my-project', OUT_DIR, makeOptions({ framework: 'nextjs' }));

    const content = vol.readFileSync(join(OUT_DIR, 'Dockerfile'), 'utf8') as string;
    // Standalone output is copied to /app (WORKDIR), preserving monorepo structure
    expect(content).toContain('COPY --from=builder /app/apps/web/.next/standalone ./');
    expect(content).toContain('COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static');
    expect(content).toContain('COPY --from=builder /app/apps/web/public ./apps/web/public');
    expect(content).toContain('CMD ["node", "apps/web/server.js"]');
  });
});