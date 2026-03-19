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
// The convex generator computes TEMPLATE_DIR relative to its own file:
// src/cli/generators/convex.ts → src/cli/templates/backend/convex
const TEMPLATE_DIR = resolve(dirname(__filename), '../../cli/templates/backend/convex');
const OUT_DIR = '/test-output';
/** Fake Convex template files — the real ones don't exist on disk. */
const TEMPLATE_FILES = {
    [join(TEMPLATE_DIR, 'schema.ts.tpl')]: "import { defineSchema } from 'convex/server';\nexport default defineSchema({ /* {{projectName}} */ });",
    [join(TEMPLATE_DIR, '_generated', 'api.d.ts.tpl')]: '// generated for {{projectName}}',
};
/** Pre-existing apps/web/package.json that convex generator reads and mutates. */
const INITIAL_WEB_PKG = JSON.stringify({ name: 'test-web', dependencies: {} }, null, 2);
describe('generateConvex', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await expect(generateConvex('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates convex/ directory with template files', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await generateConvex('my-project', OUT_DIR);
        // .tpl suffix should be stripped
        expect(vol.existsSync(join(OUT_DIR, 'convex', 'schema.ts'))).toBe(true);
        expect(vol.existsSync(join(OUT_DIR, 'convex', '_generated', 'api.d.ts'))).toBe(true);
    });
    it('creates apps/web/src/lib/backend.ts with Convex shim', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await generateConvex('my-project', OUT_DIR);
        const backendPath = join(OUT_DIR, 'apps', 'web', 'src', 'lib', 'backend.ts');
        expect(vol.existsSync(backendPath)).toBe(true);
        const content = vol.readFileSync(backendPath, 'utf8');
        expect(content).toContain("from 'convex/react'");
        expect(content).toContain('useQuery');
        expect(content).toContain('useMutation');
    });
    it('adds convex to apps/web/package.json dependencies', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await generateConvex('my-project', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'apps', 'web', 'package.json'), 'utf8'));
        expect(pkg.dependencies?.convex).toBe('latest');
    });
    it('does NOT write supabase config files', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await generateConvex('my-project', OUT_DIR);
        const files = vol.toJSON();
        const outKeys = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
        expect(outKeys.some((p) => p.includes('supabase'))).toBe(false);
    });
    it('interpolates {{projectName}} in convex template files', async () => {
        vol.fromJSON({
            ...TEMPLATE_FILES,
            [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG,
        });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await generateConvex('my-project', OUT_DIR);
        const schema = vol.readFileSync(join(OUT_DIR, 'convex', 'schema.ts'), 'utf8');
        expect(schema).toContain('my-project');
        expect(schema).not.toContain('{{projectName}}');
    });
    it('throws when template directory does not exist', async () => {
        // Only web package.json — no template dir in vol
        vol.fromJSON({ [join(OUT_DIR, 'apps', 'web', 'package.json')]: INITIAL_WEB_PKG });
        const { generateConvex } = await import('../../cli/generators/convex.js');
        await expect(generateConvex('my-project', OUT_DIR)).rejects.toThrow('Convex backend template directory not found');
    });
});
//# sourceMappingURL=convex.test.js.map