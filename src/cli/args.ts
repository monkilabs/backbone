import { parseArgs } from 'node:util';
import {
  appNameProblem,
  PRESETS,
  type CliOptions,
  type PackageOptions,
  type PresetChoice,
} from './types.js';
import { parseLocales } from './locales.js';

/** Thrown for malformed argv; callers print the message + usage and exit(1). */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export interface ParsedCliArgs {
  projectName: string | undefined;
  /** Values fixed on the command line (and via --preset) — never prompted. */
  provided: Partial<Omit<CliOptions, 'projectName'>>;
  /** True when no prompt may fire; gaps fall back to the fullstack preset. */
  nonInteractive: boolean;
  help: boolean;
  /**
   * `--setup-db`: after scaffolding, install and run `npm run db:setup` in
   * the new project, with `--admin` passed on. Null without the flag.
   */
  setupDb: { admin?: string } | null;
}

const ENUM_FLAGS = {
  monorepo: ['nx', 'turborepo'],
  framework: ['nextjs', 'astro'],
  backend: ['convex', 'supabase', 'prisma', 'drizzle', 'none'],
  cms: ['sanity', 'contentful', 'strapi', 'none'],
  testing: ['playwright', 'cypress'],
  deployment: ['vercel', 'netlify', 'cloudflare', 'dokku', 'github-pages', 'none'],
  mobile: ['ionic', 'expo', 'none'],
  payments: ['stripe', 'none'],
  observability: ['sentry', 'none'],
} as const;

type EnumFlag = keyof typeof ENUM_FLAGS;

const PACKAGE_ALIASES: Record<string, keyof PackageOptions> = {
  ui: 'uiLib',
  uilib: 'uiLib',
  email: 'emailLib',
  emaillib: 'emailLib',
  llm: 'llmLib',
  llmlib: 'llmLib',
};

export const USAGE = `Usage: backbone <project-name> [options]
       backbone check [path] [options]
       backbone unit <path>
       backbone light [path]

Scaffold a production-ready monorepo. Without flags, every choice is prompted
interactively. Any option given as a flag skips its prompt.

The check subcommand audits an existing repo against the baseline the fullstack
preset meets. The unit subcommand adds a unit: a folder with a spec, a contract
and acceptance tests, whose code can be rebuilt from them. The light subcommand
adds the baseline to a repo that holds one package, such as a small site. Run any
of them with --help for details.

Options:
  --preset fullstack           The golden path (Nx + Next.js + Convex
                               + Playwright + Dokku + Ionic + Stripe, Jest).
                               Non-interactive; combine flags to override, e.g.
                               --preset fullstack --mobile none
  --monorepo nx|turborepo
  --framework nextjs|astro
  --backend convex|supabase|prisma|drizzle|none
                               none: the site stores nothing
  --cms sanity|contentful|strapi|none
  --testing playwright|cypress
  --deployment vercel|netlify|cloudflare|dokku|github-pages|none
                               github-pages makes the web app a static export:
                               plain files, so --backend none, --payments none,
                               --observability none (Nx + Next.js only)
  --mobile ionic|expo|none
  --packages <list>            Comma-separated: ui,email,llm — or none
                               (ui is required with --framework nextjs)
  --payments stripe|none
  --observability sentry|none
  --locales <list>             The web app's languages, comma-separated, the
                               default locale first, e.g. --locales en,cs or
                               cs,en. en is required: en.json is the source
                               catalog. Default: en. More than one adds a
                               catalog per language, locale routing, the
                               Tolgee sync scripts and the translation
                               workflows (Nx + Next.js only).
  --app-name <name>            The web app's folder in apps/ and its Nx project
                               name; its browser tests are <name>-e2e.
                               Default: web
  --setup-db                   After scaffolding, run \`npm install\` and
                               \`npm run db:setup\` in the new project: a local
                               Convex backend with its sign-in keys, no Convex
                               account needed (Convex backend only). Unlike the
                               scaffold itself, this downloads packages and the
                               Convex backend.
  --admin <email>              With --setup-db: make this email an admin who can
                               sign in; its password is printed once.
  -y, --yes                    Non-interactive: anything not set by a flag
                               falls back to the fullstack preset defaults.
                               If the resolved stack stays preset-shaped
                               (nx + nextjs + convex), the full preset
                               architecture is scaffolded.
  -h, --help                   Show this help
`;

function parsePackagesFlag(raw: string): PackageOptions {
  const packages: PackageOptions = { uiLib: false, emailLib: false, llmLib: false };
  const items = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  if (items.length === 1 && items[0] === 'none') return packages;
  for (const item of items) {
    const key = PACKAGE_ALIASES[item];
    if (!key) {
      throw new UsageError(
        `Invalid --packages entry "${item}". Allowed: ui, email, llm (comma-separated) or none.`,
      );
    }
    packages[key] = true;
  }
  return packages;
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        preset: { type: 'string' },
        monorepo: { type: 'string' },
        framework: { type: 'string' },
        backend: { type: 'string' },
        cms: { type: 'string' },
        testing: { type: 'string' },
        deployment: { type: 'string' },
        mobile: { type: 'string' },
        packages: { type: 'string' },
        payments: { type: 'string' },
        observability: { type: 'string' },
        locales: { type: 'string' },
        'app-name': { type: 'string' },
        'setup-db': { type: 'boolean', default: false },
        admin: { type: 'string' },
        yes: { type: 'boolean', short: 'y', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }));
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }

  if (positionals.length > 1) {
    throw new UsageError(`Unexpected extra arguments: ${positionals.slice(1).join(' ')}`);
  }

  const provided: Partial<Omit<CliOptions, 'projectName'>> = {};

  const presetRaw = values['preset'] as string | undefined;
  let preset: PresetChoice | undefined;
  if (presetRaw !== undefined) {
    if (!(presetRaw in PRESETS)) {
      throw new UsageError(
        `Unknown preset "${presetRaw}". Available presets: ${Object.keys(PRESETS).join(', ')}.`,
      );
    }
    preset = presetRaw as PresetChoice;
    Object.assign(provided, structuredClone(PRESETS[preset]));
    provided.preset = preset;
  }

  for (const flag of Object.keys(ENUM_FLAGS) as EnumFlag[]) {
    const raw = values[flag] as string | undefined;
    if (raw === undefined) continue;
    const allowed: readonly string[] = ENUM_FLAGS[flag];
    if (!allowed.includes(raw)) {
      throw new UsageError(
        `Invalid value "${raw}" for --${flag}. Allowed: ${allowed.join(', ')}.`,
      );
    }
    (provided as Record<string, unknown>)[flag] = raw;
  }

  const packagesRaw = values['packages'] as string | undefined;
  if (packagesRaw !== undefined) {
    provided.packages = parsePackagesFlag(packagesRaw);
  }

  const localesRaw = values['locales'] as string | undefined;
  if (localesRaw !== undefined) {
    try {
      provided.locales = parseLocales(localesRaw);
    } catch (err) {
      throw new UsageError(`Invalid --locales "${localesRaw}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const appName = values['app-name'] as string | undefined;
  if (appName !== undefined) {
    const problem = appNameProblem(appName);
    if (problem) throw new UsageError(`Invalid --app-name "${appName}": ${problem}.`);
    provided.appName = appName;
  }

  const admin = values['admin'] as string | undefined;
  if (admin !== undefined && values['setup-db'] !== true) {
    throw new UsageError('--admin makes an admin on the local backend that --setup-db sets up: pass both.');
  }
  if (admin !== undefined && !/^[^@\s]+@[^@\s]+$/.test(admin.trim())) {
    throw new UsageError(`Invalid --admin "${admin}": expected an email address.`);
  }

  return {
    projectName: positionals[0],
    provided,
    nonInteractive: preset !== undefined || values['yes'] === true,
    help: values['help'] === true,
    setupDb: values['setup-db'] === true ? (admin === undefined ? {} : { admin: admin.trim() }) : null,
  };
}

/**
 * Resolves a complete option set without prompting: explicit flags win,
 * anything else falls back to the fullstack preset defaults.
 */
export function resolveNonInteractiveOptions(
  projectName: string,
  parsed: ParsedCliArgs,
): CliOptions {
  const defaults = structuredClone(PRESETS.fullstack);
  const options: CliOptions = {
    ...defaults,
    ...parsed.provided,
    packages: parsed.provided.packages ?? defaults.packages,
    projectName,
  };

  // Bare --yes (no explicit --preset): when the resolved stack is still
  // preset-shaped, scaffold the full preset — architecture included — so
  // "falls back to the fullstack preset defaults" means what it says.
  // Divergent stacks (e.g. `--yes --framework astro`) stay à-la-carte.
  if (
    options.preset === undefined &&
    options.monorepo === 'nx' &&
    options.framework === 'nextjs' &&
    options.backend === 'convex' &&
    options.mobile !== 'expo'
  ) {
    options.preset = 'fullstack';
  }

  return options;
}
