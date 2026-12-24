import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTH_BACKENDS, type CliOptions } from '../types.js';
import { appLocales, isMultiLanguage } from '../locales.js';
import { hasDeployWorkflow, hasRichCi } from './github-actions.js';

const DOCS_TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'docs',
);

function interpolate(content: string, projectName: string): string {
  return content
    .replaceAll('{{projectName}}', projectName)
    .replaceAll('{{scope}}', `@${projectName}`);
}

/**
 * The `<!-- >>> name -->` … `<!-- <<< name -->` blocks a docs template may
 * hold, and whether each applies to the scaffold. The env guide says what the
 * generated workflows do, and only the rich CI path (generateGithubActions)
 * writes the staging/production Dokku seam and mobile-build.yml. Everywhere
 * else one deploy.yml runs, and on Dokku it pushes the code for the server to
 * build.
 */
function docBlocks(options: CliOptions): Record<string, boolean> {
  const richCi = hasRichCi(options);
  const dokku = options.deployment === 'dokku';
  // These two hand the code to the host's CLI, and the host's settings hold
  // what the build and the running app read.
  const hosted = options.deployment === 'vercel' || options.deployment === 'netlify';
  return {
    'dokku-seam': dokku && richCi,
    'dokku-push': dokku && !richCi,
    hosted,
    // Cloudflare and none: deploy.yml deploys no web app.
    pages: options.deployment === 'github-pages',
    'no-deploy': !dokku && !hosted && options.deployment !== 'github-pages',
    'deploy-workflow': hasDeployWorkflow(options),
    'rich-ci': richCi,
    'simple-ci': !richCi,
    server: options.deployment !== 'github-pages',
    backend: options.backend !== 'none',
    'no-backend': options.backend === 'none',
    convex: options.backend === 'convex',
    supabase: options.backend === 'supabase',
    prisma: options.backend === 'prisma',
    drizzle: options.backend === 'drizzle',
    auth: AUTH_BACKENDS.has(options.backend),
    'no-auth': !AUTH_BACKENDS.has(options.backend),
    email: options.packages.emailLib,
    payments: options.payments === 'stripe',
    expo: options.mobile === 'expo',
    mobile: options.mobile === 'ionic',
    // More than one language: the translation workflows and the Tolgee sync
    // are written (generateI18n, generateGithubActions).
    i18n: isMultiLanguage(options),
    // docs/architecture/ is the preset's (generateDocs, below).
    adrs: options.preset === 'fullstack',
    'no-adrs': options.preset !== 'fullstack',
  };
}

/**
 * The register map's rows: one per language the app ships, its audiences'
 * cells left for the app to fill in.
 */
function registerMapRows(options: CliOptions): string {
  return appLocales(options)
    .map((locale) => `| ${locale} | _formal or informal_ | _formal or informal_ |`)
    .join('\n');
}

/**
 * Keeps the blocks that apply and drops the rest, marker lines either way. A
 * block inside a dropped one goes with it. An unknown, unclosed or malformed
 * marker throws: left in, it would ship text meant for another stack. CRLF
 * line endings are kept as they are.
 */
export function selectDocBlocks(content: string, options: CliOptions, file = 'docs template'): string {
  const applies = docBlocks(options);
  const out: string[] = [];
  const open: string[] = [];
  let dropped = 0;
  for (const raw of content.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const marker = line.match(/^<!-- (>>>|<<<) ([\w-]+) -->$/);
    if (!marker) {
      // An indented marker, or one missing a space, would pass as text and
      // ship both its own markers and the block it was meant to drop.
      if (/<!--\s*(>>>|<<<)/.test(line)) {
        throw new Error(`[docs] ${file}: malformed block marker "${line.trim()}": write "<!-- >>> name -->" alone on its line`);
      }
      if (dropped === 0) out.push(raw);
      continue;
    }
    const [, edge, name] = marker;
    if (!Object.hasOwn(applies, name)) throw new Error(`[docs] ${file}: unknown block "${name}"`);
    if (edge === '>>>') {
      open.push(name);
      if (dropped > 0 || !applies[name]) dropped++;
    } else {
      if (open.pop() !== name) throw new Error(`[docs] ${file}: "<<< ${name}" closes no open block`);
      if (dropped > 0) dropped--;
    }
  }
  if (open.length > 0) throw new Error(`[docs] ${file}: unclosed block "${open.at(-1)}"`);
  return out.join('\n');
}

/**
 * Docs scaffold for the Nx + Next.js path: skeletons for the app-level
 * documents (HLD, LLD, glossary, quality targets, data and threats, runbook),
 * the env-vars guide, the translation style guide with its register map, the
 * root CLAUDE.md lines that point agents at it and at `backbone unit`, and —
 * for the fullstack preset — the architecture ADR describing the
 * shared-library layering (the ADR documents the preset's packages, so it is
 * skipped when they don't exist).
 */
export async function generateDocs(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const s = await stat(DOCS_TEMPLATE_DIR).catch(() => null);
  if (!s?.isDirectory()) {
    throw new Error(`[docs] template directory not found: ${DOCS_TEMPLATE_DIR}`);
  }

  const docsDir = join(outDir, 'docs');
  await mkdir(docsDir, { recursive: true });

  const baseFiles = [
    'README.md',
    'HLD.md',
    'LLD.md',
    'glossary.md',
    'quality-targets.md',
    'data-and-threats.md',
    'runbook.md',
    'env-vars-management.md',
  ];
  for (const file of baseFiles) {
    const content = await readFile(join(DOCS_TEMPLATE_DIR, file), 'utf8');
    await writeFile(join(docsDir, file), interpolate(selectDocBlocks(content, options, file), projectName), 'utf8');
  }

  // Who each screen addresses and in which register, per language: the app
  // fills it in, and translators and agents write copy by it.
  const style = await readFile(join(DOCS_TEMPLATE_DIR, 'translation-style.md'), 'utf8');
  if (!style.includes('{{registerMapRows}}')) {
    throw new Error('[docs] translation-style.md: the {{registerMapRows}} placeholder is missing');
  }
  await writeFile(
    join(docsDir, 'translation-style.md'),
    interpolate(
      selectDocBlocks(style, options, 'translation-style.md').replace('{{registerMapRows}}', registerMapRows(options)),
      projectName,
    ),
    'utf8',
  );
  // The instruction file an agent loads, pointing at what it needs first. It is
  // ours outside the block `opencastle init` adds to it, so the lines stay.
  await writeFile(
    join(outDir, 'CLAUDE.md'),
    await readFile(join(DOCS_TEMPLATE_DIR, 'agent-instructions.md'), 'utf8'),
    'utf8',
  );

  // Which manifesto version the project follows, at the root, where agents and
  // `backbone check` look for it.
  await writeFile(
    join(outDir, 'manifest.yaml'),
    await readFile(join(DOCS_TEMPLATE_DIR, 'manifest.yaml'), 'utf8'),
    'utf8',
  );

  if (options.preset === 'fullstack') {
    const archDir = join(docsDir, 'architecture');
    await mkdir(archDir, { recursive: true });
    for (const file of ['README.md', 'adr-0001-shared-nx-libraries.md']) {
      const content = await readFile(join(DOCS_TEMPLATE_DIR, 'architecture', file), 'utf8');
      await writeFile(join(archDir, file), interpolate(content, projectName), 'utf8');
    }
  }
}
