export type FrameworkChoice = 'nextjs' | 'astro';
/** `none`: the site stores nothing. */
export type BackendChoice = 'convex' | 'supabase' | 'prisma' | 'drizzle' | 'none';
export type CmsChoice = 'sanity' | 'strapi' | 'contentful' | 'none';
export type TestingChoice = 'playwright' | 'cypress';
/** `github-pages` makes the web app a static export: plain files, no server. */
export type DeploymentChoice = 'vercel' | 'netlify' | 'dokku' | 'cloudflare' | 'github-pages' | 'none';
export type MonorepoChoice = 'nx' | 'turborepo';
export type MobileChoice = 'ionic' | 'expo' | 'none';
export type PaymentsChoice = 'stripe' | 'none';
export type ObservabilityChoice = 'sentry' | 'none';

/**
 * Backends that bring an auth provider. Their generators write the web app's
 * `AuthNav` and `lib/auth-actions.ts`, which the Next.js template's home page
 * and auth pages import. Prisma and Drizzle are database layers only, and an
 * app may have no backend at all: a Next.js app on those gets no auth pages and
 * an `AuthNav` that renders nothing (see generateNextjsApp).
 */
export const AUTH_BACKENDS: ReadonlySet<BackendChoice> = new Set<BackendChoice>(['convex', 'supabase']);

/** Validates project names. */
export const PROJECT_NAME_RE = /^[a-z][a-z0-9_-]{0,213}$/;

const RESERVED_PROJECT_NAMES = new Set([
  'node_modules', 'dist', 'build', 'test', 'src', 'lib',
  'bin', 'tmp', 'temp', 'cache', 'coverage',
  'check', // subcommand
  'unit', // subcommand
  'light', // subcommand
]);

/** Returns true if the name passes the regex and is not a reserved name. */
export function isValidProjectName(name: string): boolean {
  return PROJECT_NAME_RE.test(name) && !RESERVED_PROJECT_NAMES.has(name);
}

/** The web app's folder in `apps/` and its Nx project name, unless `--app-name` says otherwise. */
export const DEFAULT_APP_NAME = 'web';

/** Every other project a scaffold can hold: an app of the same name would be a second Nx project with it. */
const TAKEN_APP_NAMES = new Set([
  'mobile', 'mobile-e2e', 'web-e2e',
  'api', 'domain', 'email', 'features', 'i18n', 'llm', 'platform', 'stripe', 'ui', 'util',
  'convex', 'supabase', 'prisma', 'drizzle', 'sanity', 'contentful', 'strapi', 'tolgee',
]);

/** Returns what is wrong with a name for the web app, or null. */
export function appNameProblem(name: string): string | null {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) return 'use lowercase letters, digits and single hyphens, starting with a letter';
  if (name.endsWith('-e2e')) return 'a name that ends in "-e2e" is for the browser tests of an app';
  if (TAKEN_APP_NAMES.has(name)) return `"${name}" is the name of another project in the scaffold`;
  return null;
}

export const FRAMEWORK_DEV_PORTS: Record<FrameworkChoice, number> = {
  nextjs: 3000,
  astro: 4321,
};

export interface PackageOptions {
  uiLib: boolean;
  emailLib: boolean;
  llmLib: boolean;
}

/**
 * Incompatible combinations (validated in create.ts):
 * - astro + ionic (Ionic requires React)
 * - astro + expo (Expo requires React Native)
 * - astro + convex (Convex requires React)
 * - astro + uiLib (UI library uses React)
 * - more than one locale off Nx + Next.js
 * - github-pages with anything that needs a server, or off Nx + Next.js
 */
export interface CliOptions {
  projectName: string;
  framework: FrameworkChoice;
  backend: BackendChoice;
  cms: CmsChoice;
  testing: TestingChoice;
  deployment: DeploymentChoice;
  monorepo: MonorepoChoice;
  mobile: MobileChoice;
  packages: PackageOptions;
  payments: PaymentsChoice;
  observability: ObservabilityChoice;
  /**
   * The web app's languages (`--locales`), its default locale first; absent
   * means `['en']`. `en` is always among them, since `en.json` is the source
   * catalog. More than one needs Nx + Next.js (validated in create.ts): the
   * second catalog, the Tolgee sync and the translation workflows are written
   * only there. Read it through `appLocales()` in locales.ts.
   */
  locales?: readonly string[];
  /**
   * The web app's folder in `apps/` and its Nx project name (`--app-name`);
   * absent means `web`. The generators all write `apps/web`; renameWebApp()
   * moves it as the last step.
   */
  appName?: string;
  /**
   * Set by an explicit `--preset`, or by `--yes` when the resolved stack is
   * still preset-shaped (nx + nextjs + convex). Generators use it to emit
   * preset-only assets (e.g. the fullstack shared-library architecture);
   * `--yes` with divergent flags borrows the preset's *values* only.
   */
  preset?: PresetChoice;
}

export type PresetChoice = 'fullstack';

/**
 * Opinionated stack presets. `fullstack` is the golden path:
 * Nx + Next.js + Convex + Playwright + Dokku + Ionic + Stripe, Jest-tested.
 */
export const PRESETS: Record<PresetChoice, Omit<CliOptions, 'projectName' | 'preset'>> = {
  fullstack: {
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'dokku',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'stripe',
    observability: 'none',
  },
};

/** Thrown when the user cancels a prompt. Callers should catch and exit gracefully. */
export class CancelledError extends Error {
  constructor(message = 'Setup cancelled.') {
    super(message);
    this.name = 'CancelledError';
  }
}
