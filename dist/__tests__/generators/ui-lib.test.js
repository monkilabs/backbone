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
const TEMPLATE_DIR = resolve(dirname(__filename), '../../cli/templates/packages/ui');
const OUT_DIR = '/test-output';
const TEMPLATE_FILES = {
    [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
        name: '{{scope}}/{{projectName}}-ui',
        version: '0.0.1',
        dependencies: { tailwindcss: '^4.0.0' },
    }),
    [join(TEMPLATE_DIR, 'tsconfig.json')]: '{"extends": "../../tsconfig.base.json"}',
    [join(TEMPLATE_DIR, 'src', 'index.ts')]: '// {{scope}}/{{projectName}}-ui — entry point\nexport {};',
};
describe('generateUiLib', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateUiLib } = await import('../../cli/generators/ui-lib.js');
        await expect(generateUiLib('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates files under packages/ui/ in the output directory', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateUiLib } = await import('../../cli/generators/ui-lib.js');
        await generateUiLib('my-project', OUT_DIR);
        const uiDir = join(OUT_DIR, 'packages', 'ui');
        expect(vol.existsSync(join(uiDir, 'package.json'))).toBe(true);
        expect(vol.existsSync(join(uiDir, 'tsconfig.json'))).toBe(true);
        expect(vol.existsSync(join(uiDir, 'src', 'index.ts'))).toBe(true);
    });
    it('interpolates {{projectName}} and {{scope}} in package.json', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateUiLib } = await import('../../cli/generators/ui-lib.js');
        await generateUiLib('my-project', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'packages', 'ui', 'package.json'), 'utf8'));
        expect(pkg.name).toBe('@monkilabs/my-project-ui');
    });
    it('interpolates tokens in src/index.ts', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateUiLib } = await import('../../cli/generators/ui-lib.js');
        await generateUiLib('my-project', OUT_DIR);
        const src = vol.readFileSync(join(OUT_DIR, 'packages', 'ui', 'src', 'index.ts'), 'utf8');
        expect(src).toContain('@monkilabs/my-project-ui');
        expect(src).not.toContain('{{projectName}}');
        expect(src).not.toContain('{{scope}}');
    });
    it('includes tailwindcss dependency', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateUiLib } = await import('../../cli/generators/ui-lib.js');
        await generateUiLib('my-project', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'packages', 'ui', 'package.json'), 'utf8'));
        expect(pkg.dependencies?.tailwindcss).toBeDefined();
    });
});
//# sourceMappingURL=ui-lib.test.js.map