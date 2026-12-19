import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';
import { appLocales, SOURCE_LOCALE } from '../locales.js';

const TOLGEE_TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'i18n',
  'tolgee',
);

/**
 * The zip reader the pull unpacks Tolgee's export with, and its types. Only
 * this generator adds them, so they live here rather than in
 * TEMPLATE_VERSIONS.
 */
const ADM_ZIP_VERSION = '^0.6.1';
const ADM_ZIP_TYPES_VERSION = '^0.6.0';

/** The lines of templates/apps/web/src/i18n/routing.ts this generator rewrites. */
const ROUTING_LOCALES = "  locales: ['en'],";
const ROUTING_DEFAULT = "  defaultLocale: 'en',";

/** The source-only map in templates/i18n/tolgee/locale-map.ts. */
const LOCALE_MAP_ENTRIES = "export const REPO_TO_TOLGEE: Record<string, string> = {\n  en: 'en',\n};";

function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

/** Replaces exactly one occurrence of `find`, or fails naming the template that drifted. */
function replaceOnce(content: string, find: string, replacement: string, file: string): string {
  const at = content.indexOf(find);
  if (at === -1 || content.indexOf(find, at + find.length) !== -1) {
    throw new Error(`[i18n] ${file}: expected exactly one ${JSON.stringify(find)} to rewrite`);
  }
  return content.slice(0, at) + replacement + content.slice(at + find.length);
}

const quoted = (locales: readonly string[]) => locales.map((l) => `'${l}'`).join(', ');

async function copyInterpolated(src: string, dest: string, projectName: string): Promise<void> {
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(src, { withFileTypes: true })) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyInterpolated(srcPath, destPath, projectName);
    } else {
      await writeFile(destPath, interpolate(await readFile(srcPath, 'utf8'), projectName), 'utf8');
    }
  }
}

interface ProjectJson {
  targets?: Record<string, unknown>;
  [key: string]: unknown;
}

interface PackageJson {
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
}

async function readJson<T>(path: string, writtenBy: string): Promise<T> {
  const raw = await readFile(path, 'utf8').catch((err: unknown) => {
    throw new Error(`[i18n] ${path} is missing; the ${writtenBy} generator must run first (${String(err)})`);
  });
  return JSON.parse(raw) as T;
}

/**
 * The languages of a web app with more than one (`--locales en,cs`), for the
 * Nx + Next.js stack create.ts allows it on. Runs after the Next.js template
 * and the preset overlay, which write the final `en.json`, and before the
 * GitHub Actions generator, which writes the translation check for the
 * catalogs and the push workflow for the scripts it finds here:
 *
 * - `apps/web/messages/<locale>.json` for each locale but `en`, a copy of
 *   `en.json`: the app serves English there until translations are pulled,
 *   and every catalog has every key, as the translation check requires
 * - `apps/web/src/i18n/routing.ts` lists the locales, the first as default
 * - `scripts/tolgee/`: the push and pull scripts with their guards and
 *   tests, an Nx project of their own, its locale map naming each locale
 *   under the same tag in Tolgee
 * - `i18n-push`, `i18n-pull` and `i18n-sync` targets on the web project
 * - `adm-zip` (the pull unpacks Tolgee's export zip) as a devDependency
 */
export async function generateI18n(projectName: string, outDir: string, options: CliOptions): Promise<void> {
  const locales = appLocales(options);
  const templateStat = await stat(TOLGEE_TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(`[i18n] Tolgee template directory not found: ${TOLGEE_TEMPLATE_DIR}`);
  }

  const webDir = join(outDir, 'apps', 'web');
  const messagesDir = join(webDir, 'messages');
  const source = join(messagesDir, `${SOURCE_LOCALE}.json`);
  if (!(await stat(source).catch(() => null))?.isFile()) {
    throw new Error(`[i18n] ${source} is missing; the Next.js generator must run first`);
  }
  for (const locale of locales) {
    if (locale !== SOURCE_LOCALE) await copyFile(source, join(messagesDir, `${locale}.json`));
  }

  const routingPath = join(webDir, 'src', 'i18n', 'routing.ts');
  const routing = await readFile(routingPath, 'utf8');
  await writeFile(
    routingPath,
    replaceOnce(
      replaceOnce(routing, ROUTING_LOCALES, `  locales: [${quoted(locales)}],`, 'routing.ts'),
      ROUTING_DEFAULT,
      `  defaultLocale: '${locales[0]}',`,
      'routing.ts',
    ),
    'utf8',
  );

  const tolgeeDir = join(outDir, 'scripts', 'tolgee');
  await copyInterpolated(TOLGEE_TEMPLATE_DIR, tolgeeDir, projectName);
  const localeMapPath = join(tolgeeDir, 'locale-map.ts');
  // A bare key where it is an identifier (`cs`), quoted where it is not (`'pt-BR'`).
  const key = (locale: string) => (/^[a-z]+$/.test(locale) ? locale : `'${locale}'`);
  const entries = locales.map((locale) => `  ${key(locale)}: '${locale}',`).join('\n');
  await writeFile(
    localeMapPath,
    replaceOnce(
      await readFile(localeMapPath, 'utf8'),
      LOCALE_MAP_ENTRIES,
      `export const REPO_TO_TOLGEE: Record<string, string> = {\n${entries}\n};`,
      'locale-map.ts',
    ),
    'utf8',
  );

  const projectPath = join(webDir, 'project.json');
  const project = await readJson<ProjectJson>(projectPath, 'Next.js');
  project.targets = {
    ...project.targets,
    'i18n-push': { executor: 'nx:run-commands', options: { command: 'tsx scripts/tolgee/push.ts --project=web' } },
    'i18n-pull': { executor: 'nx:run-commands', options: { command: 'tsx scripts/tolgee/pull.ts --project=web' } },
    'i18n-sync': {
      executor: 'nx:run-commands',
      options: { commands: ['nx run web:i18n-push', 'nx run web:i18n-pull'], parallel: false },
    },
  };
  await writeFile(projectPath, JSON.stringify(project, null, 2) + '\n', 'utf8');

  const pkgPath = join(outDir, 'package.json');
  const pkg = await readJson<PackageJson>(pkgPath, 'monorepo');
  pkg.devDependencies = {
    ...pkg.devDependencies,
    'adm-zip': ADM_ZIP_VERSION,
    '@types/adm-zip': ADM_ZIP_TYPES_VERSION,
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
