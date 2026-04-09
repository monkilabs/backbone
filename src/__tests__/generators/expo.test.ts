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

describe('generateExpo', () => {
  beforeEach(() => {
    vol.reset();
    vol.mkdirSync(OUT_DIR, { recursive: true });
  });

  it('resolves without throwing', async () => {
    const { generateExpo } = await import('../../cli/generators/expo.js');
    await expect(generateExpo('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates apps/mobile/package.json', async () => {
    const { generateExpo } = await import('../../cli/generators/expo.js');
    await generateExpo('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'apps', 'mobile', 'package.json'))).toBe(true);
  });

  it('creates apps/mobile/app.json', async () => {
    const { generateExpo } = await import('../../cli/generators/expo.js');
    await generateExpo('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'apps', 'mobile', 'app.json'))).toBe(true);
  });

  it('creates apps/mobile/tsconfig.json', async () => {
    const { generateExpo } = await import('../../cli/generators/expo.js');
    await generateExpo('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'apps', 'mobile', 'tsconfig.json'))).toBe(true);
  });

  it('creates apps/mobile/src/index.tsx', async () => {
    const { generateExpo } = await import('../../cli/generators/expo.js');
    await generateExpo('my-project', OUT_DIR, makeOptions());
    expect(vol.existsSync(join(OUT_DIR, 'apps', 'mobile', 'src', 'index.tsx'))).toBe(true);
  });

  it('includes project name in app.json', async () => {
    const { generateExpo } = await import('../../cli/generators/expo.js');
    await generateExpo('my-cool-app', OUT_DIR, makeOptions({ projectName: 'my-cool-app' }));

    const appConfig = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'apps', 'mobile', 'app.json'), 'utf8') as string,
    );
    expect(appConfig.expo.name).toBe('my-cool-app');
  });
});