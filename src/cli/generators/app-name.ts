import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Every way a scaffold names the web app: its folder, its Nx project, and its
 * browser tests, which are a project of their own. The rest of the word "web"
 * is prose ("the web app") or the `scope:web` tag, and stays.
 */
const NAMES: readonly [pattern: RegExp, replacement: (name: string) => string][] = [
  [/\bapps\/web(?=-e2e\b|[^\w-]|$)/g, (name) => `apps/${name}`],
  [/(?<![\w/-])web-e2e\b/g, (name) => `${name}-e2e`],
  // The e2e project reaches the app beside it: cwd: '../web'.
  [/(['"]\.\.\/)web(?=['"/])/g, (name) => `$1${name}`],
  [/\bnx (build|serve|test|lint|typecheck|coverage) web(?![\w-])/g, (name) => `nx $1 ${name}`],
  [/\bnx run web(?=:)/g, (name) => `nx run ${name}`],
  [/(--filter=)web(?![\w-])/g, (name) => `$1${name}`],
];

/** Lines that are the app's name only in the file that holds them. */
const IN_FILE: readonly [file: RegExp, pattern: RegExp, replacement: (name: string) => string][] = [
  [/^apps\/web\/(project|package)\.json$/, /^( {2}"name": "(?:[\w-]+-)?)web(?=")/m, (name) => `$1${name}`],
  [/^apps\/web\/jest\.config\.ts$/, /(displayName: ')web(?=')/, (name) => `$1${name}`],
  [/^apps\/web-e2e\/project\.json$/, /("implicitDependencies": \[")web(?="\])/, (name) => `$1${name}`],
  // The translation sync knows the app by the name of its Nx project.
  [/^(scripts\/tolgee\/.*|apps\/web\/project\.json)$/, /(['"`=(])web(?=['"`),\s])/g, (name) => `$1${name}`],
  [/^scripts\/tolgee\/projects\.ts$/, /^ {2}web(?=: \{)/m, (name) => `  ${name.includes('-') ? `'${name}'` : name}`],
  // The shared action builds apps/web/Dockerfile unless it is told of another.
  [/^\.github\/workflows\/deploy(-production)?\.yml$/, /(\/build-web-image@.*\n( +)with:\n)/, (name) => `$1$2  file: ./apps/${name}/Dockerfile\n`],
  // The folder tree: the descriptions stay in line where the name is short enough.
  [/^README\.md$/, /^ {2}web\/ +/m, (name) => `  ${`${name}/`.padEnd(13)} `],
  [/^README\.md$/, /^ {2}web-e2e\/ +/m, (name) => `  ${`${name}-e2e/`.padEnd(13)} `],
];

async function filesIn(dir: string, prefix = ''): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) files.push(...(await filesIn(join(dir, entry.name), `${path}/`)));
    else files.push(path);
  }
  return files;
}

/** Gives the web app its own name, in every file of a finished scaffold and on its two folders. */
export async function renameWebApp(outDir: string, name: string): Promise<void> {
  for (const file of await filesIn(outDir)) {
    const raw = await readFile(join(outDir, file));
    if (raw.includes(0)) continue;
    const before = raw.toString('utf8');
    let after = before;
    for (const [where, pattern, replacement] of IN_FILE) {
      if (where.test(file)) after = after.replace(pattern, replacement(name));
    }
    for (const [pattern, replacement] of NAMES) after = after.replace(pattern, replacement(name));
    if (after !== before) await writeFile(join(outDir, file), after, 'utf8');
  }
  for (const folder of ['web', 'web-e2e']) {
    await rename(join(outDir, 'apps', folder), join(outDir, 'apps', folder.replace(/^web/, name))).catch((err: unknown) => {
      // Only the Nx + Next.js + Playwright scaffold has a project for its browser tests.
      if (folder === 'web-e2e' && err instanceof Error && 'code' in err && err.code === 'ENOENT') return;
      throw err;
    });
  }
}
