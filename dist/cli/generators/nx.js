import { mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../..', 'templates', 'nx');
const EMPTY_STUBS = ['apps', 'packages', 'templates', 'docs'];
/**
 * Interpolates `{{projectName}}` placeholders in a string.
 */
function interpolate(content, projectName) {
    return content.replaceAll('{{projectName}}', projectName);
}
/**
 * Recursively copy a directory tree, interpolating `{{projectName}}` in all
 * text file contents.
 */
async function copyInterpolated(src, dest, projectName) {
    await mkdir(dest, { recursive: true });
    const entries = await readdir(src, { withFileTypes: true });
    for (const entry of entries) {
        const srcPath = join(src, entry.name);
        const destPath = join(dest, entry.name);
        if (entry.isDirectory()) {
            await copyInterpolated(srcPath, destPath, projectName);
        }
        else {
            const finalDest = entry.name === '_gitignore'
                ? join(dest, '.gitignore')
                : destPath;
            const raw = await readFile(srcPath, 'utf8');
            await writeFile(finalDest, interpolate(raw, projectName), 'utf8');
        }
    }
}
/**
 * Generate a new Nx workspace at `outDir` for the given `projectName`.
 *
 * Throws if `outDir` already exists to prevent accidental overwrites.
 */
export async function generateNxWorkspace(projectName, outDir) {
    if (existsSync(outDir)) {
        throw new Error(`Output directory already exists: ${outDir}`);
    }
    await mkdir(outDir, { recursive: true });
    // Check templates directory exists before attempting to copy
    let templateExists = false;
    try {
        const s = await stat(TEMPLATE_DIR);
        templateExists = s.isDirectory();
    }
    catch {
        // template dir absent — skip file copy, stubs still created below
    }
    if (templateExists) {
        await copyInterpolated(TEMPLATE_DIR, outDir, projectName);
    }
    // Ensure required empty stub directories always exist
    for (const stub of EMPTY_STUBS) {
        await mkdir(join(outDir, stub), { recursive: true });
    }
}
//# sourceMappingURL=nx.js.map