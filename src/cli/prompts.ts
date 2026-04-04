import * as clack from '@clack/prompts';
import type { CliOptions, FrameworkChoice, BackendChoice, CmsChoice, TestingChoice, DeploymentChoice, MonorepoChoice, MobileChoice } from './types.js';
import { CancelledError } from './types.js';

export async function collectOptions(projectName: string): Promise<CliOptions> {
  clack.intro('🏗  BACKBONE — monorepo scaffolding');

  const monorepo = await clack.select<MonorepoChoice>({
    message: 'Select a monorepo tool:',
    options: [
      { value: 'nx', label: 'Nx', hint: 'Smart monorepo build system' },
      { value: 'turborepo', label: 'Turborepo', hint: 'Incremental build system by Vercel' },
    ],
  });

  if (clack.isCancel(monorepo)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }

  const framework = await clack.select<FrameworkChoice>({
    message: 'Select a framework:',
    options: [
      { value: 'nextjs', label: 'Next.js', hint: 'Full-stack React framework' },
      { value: 'astro', label: 'Astro', hint: 'Content-driven static site framework' },
    ],
  });

  if (clack.isCancel(framework)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }

  const backendOptions: { value: BackendChoice; label: string; hint: string }[] = [
    { value: 'supabase', label: 'Supabase', hint: 'Postgres + Auth + Storage' },
    { value: 'prisma', label: 'Prisma', hint: 'Type-safe database ORM' },
  ];
  if (framework !== 'astro') {
    backendOptions.unshift({ value: 'convex', label: 'Convex', hint: 'Real-time serverless backend' });
  }

  const backend = await clack.select<BackendChoice>({
    message: 'Select a backend:',
    options: backendOptions,
  });

  if (clack.isCancel(backend)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }

  const cms = await clack.select<CmsChoice>({
    message: 'Select a CMS:',
    options: [
      { value: 'sanity', label: 'Sanity', hint: 'Structured content platform' },
      { value: 'contentful', label: 'Contentful', hint: 'API-first content platform' },
      { value: 'strapi', label: 'Strapi', hint: 'Open-source headless CMS' },
      { value: 'none', label: 'None', hint: 'No CMS' },
    ],
  });

  if (clack.isCancel(cms)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }

  const testing = await clack.select<TestingChoice>({
    message: 'Select an E2E testing framework:',
    options: [
      { value: 'playwright', label: 'Playwright', hint: 'Cross-browser E2E testing' },
      { value: 'cypress', label: 'Cypress', hint: 'Component & E2E testing' },
    ],
  });

  if (clack.isCancel(testing)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }

  const deployment = await clack.select<DeploymentChoice>({
    message: 'Select a deployment platform:',
    options: [
      { value: 'vercel', label: 'Vercel', hint: 'Edge-first deployment platform' },
      { value: 'netlify', label: 'Netlify', hint: 'Web platform with serverless functions' },
      { value: 'coolify', label: 'Coolify', hint: 'Self-hosted deployment via webhook' },
      { value: 'none', label: 'None', hint: 'No deployment config' },
    ],
  });

  if (clack.isCancel(deployment)) {
    clack.cancel('Setup cancelled.');
    throw new CancelledError();
  }

  let mobile: MobileChoice = 'none';
  if (framework !== 'astro') {
    const mobileResult = await clack.select<MobileChoice>({
      message: 'Select a mobile option:',
      options: [
        { value: 'ionic', label: 'Ionic', hint: 'Cross-platform mobile app' },
        { value: 'none', label: 'None', hint: 'No mobile app' },
      ],
    });

    if (clack.isCancel(mobileResult)) {
      clack.cancel('Setup cancelled.');
      throw new CancelledError();
    }
    mobile = mobileResult;
  }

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
    packages: {
      uiLib: selectedPackages.includes('uiLib'),
      emailLib: selectedPackages.includes('emailLib'),
      llmLib: selectedPackages.includes('llmLib'),
    },
  };
}
