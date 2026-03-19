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
const TEMPLATE_DIR = resolve(dirname(__filename), '../../cli/templates/nx');
const OUT_DIR = '/test-output/my-project';
// Pre-built template fixture
const TEMPLATE_FILES = {
    [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
        name: '@monkilabs/{{projectName}}',
        version: '0.0.1',
        private: true,
        devDependencies: { nx: '^19.0.0' },
    }),
    [join(TEMPLATE_DIR, 'nx.json')]: '{"$schema": "nx-schema.json"}',
    [join(TEMPLATE_DIR, 'tsconfig.base.json')]: '{"compilerOptions": {}}',
    [join(TEMPLATE_DIR, 'README.md')]: '# {{projectName}}\n\nWelcome to {{projectName}}!',
    [join(TEMPLATE_DIR, '.gitignore')]: 'node_modules/\ndist/',
};
describe('generateNxWorkspace', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await expect(generateNxWorkspace('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates all template files in output directory', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await generateNxWorkspace('my-project', OUT_DIR);
        expect(vol.existsSync(join(OUT_DIR, 'package.json'))).toBe(true);
        expect(vol.existsSync(join(OUT_DIR, 'nx.json'))).toBe(true);
        expect(vol.existsSync(join(OUT_DIR, 'tsconfig.base.json'))).toBe(true);
        expect(vol.existsSync(join(OUT_DIR, 'README.md'))).toBe(true);
        expect(vol.existsSync(join(OUT_DIR, '.gitignore'))).toBe(true);
    });
    it('interpolates {{projectName}} in file contents', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await generateNxWorkspace('my-project', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8'));
        expect(pkg.name).toBe('@monkilabs/my-project');
        const readme = vol.readFileSync(join(OUT_DIR, 'README.md'), 'utf8');
        expect(readme).toContain('my-project');
        expect(readme).not.toContain('{{projectName}}');
    });
    it('creates required stub directories', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await generateNxWorkspace('my-project', OUT_DIR);
        for (const stub of ['apps', 'packages', 'templates', 'docs']) {
            expect(vol.existsSync(join(OUT_DIR, stub))).toBe(true);
        }
    });
    it('throws if output directory already exists', async () => {
        vol.fromJSON({ ...TEMPLATE_FILES, [`${OUT_DIR}/.keep`]: '' });
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await expect(generateNxWorkspace('my-project', OUT_DIR)).rejects.toThrow('Output directory already exists');
    });
    it('still creates stub dirs even when template directory is missing', async () => {
        // Empty vol — no template files
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await generateNxWorkspace('my-project', OUT_DIR);
        for (const stub of ['apps', 'packages', 'templates', 'docs']) {
            expect(vol.existsSync(join(OUT_DIR, stub))).toBe(true);
        }
    });
    it('uses the provided project name in generated package.json name', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNxWorkspace } = await import('../../cli/generators/nx.js');
        await generateNxWorkspace('awesome-app', `${OUT_DIR}-other`);
        const pkg = JSON.parse(vol.readFileSync(join(`${OUT_DIR}-other`, 'package.json'), 'utf8'));
        expect(pkg.name).toBe('@monkilabs/awesome-app');
    });
});
//# sourceMappingURL=nx.test.js.map