import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../../cli/types.js';
import { TEMPLATE_VERSIONS } from '../../cli/versions.js';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
// The supabase generator computes TEMPLATE_DIR relative to its own file:
// src/cli/generators/supabase.ts → templates/backend/supabase
const TEMPLATE_DIR = resolve(dirname(__filename), '../../../templates/backend/supabase');
const OUT_DIR = '/test-output';

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'supabase',
    cms: 'none',
    testing: 'playwright',
    deployment: 'none',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'none',
    observability: 'none',
    ...overrides,
  };
}

/** Fake Supabase template files — mirroring the real template structure with supabase/ subfolder. */
const TEMPLATE_FILES = {
  [join(TEMPLATE_DIR, 'supabase', 'config.toml')]:
    '[api]\nenabled = true\n# project: {{projectName}}',
  [join(TEMPLATE_DIR, 'supabase', 'migrations', '.gitkeep')]: '',
};

/** Pre-existing root package.json that supabase generator reads and mutates. */
const INITIAL_ROOT_PKG = JSON.stringify({ name: 'test-web', dependencies: {} }, null, 2);

describe('generateSupabase', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await expect(generateSupabase('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates supabase/ directory with template files', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await generateSupabase('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'supabase', 'config.toml'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'supabase', 'migrations', '.gitkeep'))).toBe(true);
  });

  it('creates apps/web/src/lib/backend.ts with Supabase shim', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await generateSupabase('my-project', OUT_DIR, makeOptions());

    const backendPath = join(OUT_DIR, 'apps', 'web', 'src', 'lib', 'backend.ts');
    expect(vol.existsSync(backendPath)).toBe(true);

    const content = vol.readFileSync(backendPath, 'utf8') as string;
    expect(content).toContain("from '@supabase/supabase-js'");
    expect(content).toContain('createClient');
  });

  it('adds @supabase/supabase-js to root package.json dependencies', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await generateSupabase('my-project', OUT_DIR, makeOptions());

    const pkg = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string,
    );
    // Pinned: the generated useAuth depends on how supabase-js reports errors.
    expect(pkg.dependencies?.['@supabase/supabase-js']).toBe(TEMPLATE_VERSIONS.supabaseJs);
  });

  it('does NOT write convex config files', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await generateSupabase('my-project', OUT_DIR, makeOptions());

    const files = vol.toJSON();
    const outKeys = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
    expect(outKeys.some((p) => p.includes('/convex/'))).toBe(false);
  });

  it('interpolates {{projectName}} in supabase template files', async () => {
    vol.fromJSON({
      ...TEMPLATE_FILES,
      [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG,
    });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await generateSupabase('my-project', OUT_DIR, makeOptions());

    const config = vol.readFileSync(join(OUT_DIR, 'supabase', 'config.toml'), 'utf8') as string;
    expect(config).toContain('my-project');
    expect(config).not.toContain('{{projectName}}');
  });

  it('throws when template directory does not exist', async () => {
    vol.fromJSON({ [join(OUT_DIR, 'package.json')]: INITIAL_ROOT_PKG });
    const { generateSupabase } = await import('../../cli/generators/supabase.js');
    await expect(generateSupabase('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
      '[Supabase] backend template directory not found',
    );
  });
});
