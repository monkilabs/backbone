import * as clack from '@clack/prompts';
import type { CliOptions, FrameworkChoice, BackendChoice, CmsChoice, TestingChoice, DeploymentChoice, MonorepoChoice, MobileChoice, PaymentsChoice, ObservabilityChoice } from './types.js';
import { CancelledError } from './types.js';
import { DEFAULT_LOCALES, parseLocales } from './locales.js';

/** Option values already fixed (by CLI flags / a preset) — their prompts are skipped. */
export type ProvidedOptions = Partial<Omit<CliOptions, 'projectName'>>;

/**
 * The options asked before the languages, each a prompt unless a flag gave it.
 * (Mobile is not asked on Astro, where the languages are not asked either.)
 */
const STACK_OPTIONS = [
  'monorepo',
  'framework',
  'backend',
  'cms',
  'testing',
  'deployment',
  'mobile',
  'packages',
  'payments',
  'observability',
] as const satisfies readonly (keyof ProvidedOptions)[];

/** Returns `provided` if set, otherwise runs the prompt and unwraps cancellation. */
async function resolveOption<T>(
  provided: T | undefined,
  prompt: () => Promise<T | symbol>,
): Promise<T> {
  if (provided !== undefined) return provided;
  const result = await prompt();
  if (clack.isCancel(result)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }
  return result as T;
}

export async function collectOptions(
  projectName: string,
  provided: ProvidedOptions = {},
): Promise<CliOptions> {
  clack.intro('🏗  BACKBONE — monorepo scaffolding');

  const monorepo = await resolveOption<MonorepoChoice>(provided.monorepo, () =>
    clack.select<MonorepoChoice>({
      message: 'Select a monorepo tool:',
      options: [
        { value: 'nx', label: 'Nx', hint: 'Smart monorepo build system' },
        { value: 'turborepo', label: 'Turborepo', hint: 'Incremental build system by Vercel' },
      ],
    }),
  );

  const framework = await resolveOption<FrameworkChoice>(provided.framework, () =>
    clack.select<FrameworkChoice>({
      message: 'Select a framework:',
      options: [
        { value: 'nextjs', label: 'Next.js', hint: 'Full-stack React framework' },
        { value: 'astro', label: 'Astro', hint: 'Content-driven static site framework' },
      ],
    }),
  );

  const backendOptions: { value: BackendChoice; label: string; hint: string }[] = [
    { value: 'supabase', label: 'Supabase', hint: 'Postgres + Auth + Storage' },
    { value: 'prisma', label: 'Prisma', hint: 'Type-safe database ORM' },
    { value: 'drizzle', label: 'Drizzle ORM', hint: 'Type-safe SQL ORM with migrations' },
    { value: 'none', label: 'None', hint: 'The site stores nothing' },
  ];
  if (framework !== 'astro') {
    backendOptions.unshift({ value: 'convex', label: 'Convex', hint: 'Real-time serverless backend' });
  }

  const backend = await resolveOption<BackendChoice>(provided.backend, () =>
    clack.select<BackendChoice>({
      message: 'Select a backend:',
      options: backendOptions,
    }),
  );

  const cms = await resolveOption<CmsChoice>(provided.cms, () =>
    clack.select<CmsChoice>({
      message: 'Select a CMS:',
      options: [
        { value: 'sanity', label: 'Sanity', hint: 'Structured content platform' },
        { value: 'contentful', label: 'Contentful', hint: 'API-first content platform' },
        { value: 'strapi', label: 'Strapi', hint: 'Open-source headless CMS' },
        { value: 'none', label: 'None', hint: 'No CMS' },
      ],
    }),
  );

  const testing = await resolveOption<TestingChoice>(provided.testing, () =>
    clack.select<TestingChoice>({
      message: 'Select an E2E testing framework:',
      options: [
        { value: 'playwright', label: 'Playwright', hint: 'Cross-browser E2E testing' },
        { value: 'cypress', label: 'Cypress', hint: 'Component & E2E testing' },
      ],
    }),
  );

  const deployment = await resolveOption<DeploymentChoice>(provided.deployment, () =>
    clack.select<DeploymentChoice>({
      message: 'Select a deployment platform:',
      options: [
        { value: 'vercel', label: 'Vercel', hint: 'Edge-first deployment platform' },
        { value: 'netlify', label: 'Netlify', hint: 'Web platform with serverless functions' },
        { value: 'cloudflare', label: 'Cloudflare', hint: 'Workers, Pages, and edge computing' },
        { value: 'dokku', label: 'Dokku', hint: 'self-hosted — signed image, deployed by digest' },
        // Plain files: nothing on the server's side can come with them (create.ts).
        ...(monorepo === 'nx' && framework === 'nextjs' && backend === 'none'
          ? [{ value: 'github-pages' as const, label: 'GitHub Pages', hint: 'Static export: plain files, no server' }]
          : []),
        { value: 'none', label: 'None', hint: 'No deployment config' },
      ],
    }),
  );

  let mobile: MobileChoice = 'none';
  if (framework !== 'astro') {
    mobile = await resolveOption<MobileChoice>(provided.mobile, () =>
      clack.select<MobileChoice>({
        message: 'Select a mobile option:',
        options: [
          { value: 'ionic', label: 'Ionic', hint: 'Cross-platform mobile app' },
          { value: 'expo', label: 'Expo', hint: 'React Native framework with EAS builds' },
          { value: 'none', label: 'None', hint: 'No mobile app' },
        ],
      }),
    );
  }

  let packages = provided.packages;
  if (packages === undefined) {
    const packageOptions: { value: string; label: string; hint: string }[] = [
      { value: 'emailLib', label: 'Email Library', hint: 'Email templates with Resend' },
      { value: 'llmLib', label: 'LLM Library', hint: 'AI/LLM utilities' },
    ];
    if (framework !== 'astro') {
      packageOptions.unshift({ value: 'uiLib', label: 'UI Library', hint: 'Shared component library (React)' });
    }

    const selectedPackages = await clack.multiselect<string>({
      message: 'Select packages to include:',
      options: packageOptions,
      initialValues: [],
    });

    if (clack.isCancel(selectedPackages)) {
      clack.cancel('Setup cancelled.');
      throw new CancelledError();
    }

    packages = {
      uiLib: selectedPackages.includes('uiLib'),
      emailLib: selectedPackages.includes('emailLib'),
      llmLib: selectedPackages.includes('llmLib'),
    };
  }

  // A static site has no server to take a webhook or to report from.
  const staticSite = deployment === 'github-pages';
  const payments = await resolveOption<PaymentsChoice>(provided.payments ?? (staticSite ? 'none' : undefined), () =>
    clack.select<PaymentsChoice>({
      message: 'Select a payments integration:',
      options: [
        { value: 'stripe', label: 'Stripe', hint: 'Payments, billing, and subscriptions' },
        { value: 'none', label: 'None', hint: 'No payments integration' },
      ],
    }),
  );

  const observability = await resolveOption<ObservabilityChoice>(provided.observability ?? (staticSite ? 'none' : undefined), () =>
    clack.select<ObservabilityChoice>({
      message: 'Select an observability platform:',
      options: [
        { value: 'sentry', label: 'Sentry', hint: 'Error monitoring and performance tracing' },
        { value: 'none', label: 'None', hint: 'No observability platform' },
      ],
    }),
  );

  // More than one language is wired only on Nx + Next.js (create.ts), so
  // elsewhere the question has one possible answer and is not asked. Nor is it
  // asked of a run that gave every other option as a flag: that is a script,
  // written before this question existed, and it would stop at a prompt it
  // cannot answer. It gets the default; --locales chooses otherwise.
  const answeredAQuestion = STACK_OPTIONS.some((key) => provided[key] === undefined);
  let locales = provided.locales;
  if (locales === undefined && answeredAQuestion && monorepo === 'nx' && framework === 'nextjs') {
    const answer = await resolveOption<string>(undefined, () =>
      clack.text({
        message: 'Which languages does the web app ship? (comma-separated, the default first; en is required)',
        placeholder: 'en,cs',
        initialValue: DEFAULT_LOCALES.join(','),
        validate: (value) => {
          try {
            parseLocales(value);
            return undefined;
          } catch (err) {
            return err instanceof Error ? err.message : String(err);
          }
        },
      }),
    );
    locales = parseLocales(answer);
  }

  clack.outro('Options collected — scaffolding your project…');

  return {
    projectName,
    monorepo,
    framework,
    backend,
    cms,
    testing,
    deployment,
    mobile,
    packages,
    payments,
    observability,
    locales: locales ?? DEFAULT_LOCALES,
    ...(provided.appName !== undefined ? { appName: provided.appName } : {}),
    ...(provided.preset !== undefined ? { preset: provided.preset } : {}),
  };
}
