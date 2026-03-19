import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
// src/cli/generators/supabase.ts → src/cli/templates/backend/supabase
const TEMPLATE_DIR = resolve(dirname(__filename), '../../cli/templates/backend/supabase');
const OUT_DIR = '/test-output';
/** Fake Supabase template files — the real ones don't exist on disk. */
const TEMPLATE_FILES = {
    [join(TEMPLATE_DIR, 'config.toml')]: '[api]\nenabled = true\n# project: {{projectName}}',
    [join(TEMPLATE_DIR, 'migrations', '.gitkeep')]: '',
};
/** Pre-existing apps/web/package.json that supabase generator reads and mutates. */
const INITIAL_WEB_PKG = JSON.stringify({ name: 'test-web', dependencies: {} }, null, 2);
describe('generateSupabase', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await expect(generateSupabase('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates supabase/ directory with template files', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await generateSupabase('my-project', OUT_DIR);
        expect(vol.existsSync(join(OUT_DIR, 'supabase', 'config.toml'))).toBe(true);
        expect(vol.existsSync(join(OUT_DIR, 'supabase', 'migrations', '.gitkeep'))).toBe(true);
    });
    it('creates apps/web/src/lib/backend.ts with Supabase shim', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await generateSupabase('my-project', OUT_DIR);
        const backendPath = join(OUT_DIR, 'apps', 'web', 'src', 'lib', 'backend.ts');
        expect(vol.existsSync(backendPath)).toBe(true);
        const content = vol.readFileSync(backendPath, 'utf8');
        expect(content).toContain("from '@supabase/supabase-js'");
        expect(content).toContain('createClient');
    });
    it('adds @supabase/supabase-js to apps/web/package.json dependencies', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await generateSupabase('my-project', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'package.json'), 'utf8'));
        expect(pkg.dependencies?.['@supabase/supabase-js']).toBe('latest');
    });
    it('does NOT write convex config files', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await generateSupabase('my-project', OUT_DIR);
        const files = vol.toJSON();
        const outKeys = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
        expect(outKeys.some((p) => p.includes('/convex/'))).toBe(false);
    });
    it('interpolates {{projectName}} in supabase template files', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await generateSupabase('my-project', OUT_DIR);
        const config = vol.readFileSync(join(OUT_DIR, 'supabase', 'config.toml'), 'utf8');
        expect(config).toContain('my-project');
        expect(config).not.toContain('{{projectName}}');
    });
    it('throws when template directory does not exist', async () => {
        vol.fromJSON({ [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG });
        const { generateSupabase } = await import('../../cli/generators/supabase.js');
        await expect(generateSupabase('my-project', OUT_DIR)).rejects.toThrow('Supabase backend template directory not found');
    });
});
//# sourceMappingURL=supabase.test.js.map