import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../..', 'templates', 'packages', 'email');
const SCOPE = '@monkilabs';
function interpolate(content, projectName) {
    return content
        .replaceAll('{{projectName}}', projectName)
        .replaceAll('{{scope}}', SCOPE);
}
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
            const raw = await readFile(srcPath, 'utf8');
            await writeFile(destPath, interpolate(raw, projectName), 'utf8');
        }
    }
}
/**
 * Generate the Email library package under `outDir/packages/email/`.
 *
 * Copies templates from `templates/packages/email/`, replacing
 * `{{projectName}}` and `{{scope}}` tokens in all file contents.
 */
export async function generateEmailLib(projectName, outDir) {
    const dest = join(outDir, 'packages', 'email');
    await copyInterpolated(TEMPLATE_DIR, dest, projectName);
}
//# sourceMappingURL=email-lib.js.map