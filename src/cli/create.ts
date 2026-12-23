import * as clack from '@clack/prompts';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, unlink, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateNxWorkspace } from './generators/nx.js';
import { generateTurborepo } from './generators/turborepo.js';
import { generateNextjsApp } from './generators/nextjs.js';
import { generateAstroApp } from './generators/astro.js';
import { generateIonicApp } from './generators/ionic.js';
import { generateUiLib } from './generators/ui-lib.js';
import { generateLlmLib } from './generators/llm-lib.js';
import { generateEmailLib } from './generators/email-lib.js';
import { generateConvex } from './generators/convex.js';
import { generateSupabase } from './generators/supabase.js';
import { generatePrisma } from './generators/prisma.js';
import { generateSanity } from './generators/sanity.js';
import { generateContentful } from './generators/contentful.js';
import { generateStrapi } from './generators/strapi.js';
import { generateCypress } from './generators/cypress.js';
import { generatePlaywright } from './generators/playwright.js';
import { generateVitest } from './generators/vitest.js';
import { generateVercel } from './generators/vercel.js';
import { generateNetlify } from './generators/netlify.js';
import { generateCloudflare } from './generators/cloudflare.js';
import { generateDokku } from './generators/dokku.js';
import { generateDrizzle } from './generators/drizzle.js';
import { generateExpo } from './generators/expo.js';
import { generateSentry } from './generators/sentry.js';
import { generateStripe } from './generators/stripe.js';
import { generateGithubActions } from './generators/github-actions.js';
import { generateReadme } from './generators/readme.js';
import { generateSharedLibs } from './generators/shared-libs.js';
import { generateEnvSetup } from './generators/env-setup.js';
import { generateDocs } from './generators/docs.js';
import { generateI18n } from './generators/i18n.js';
import { generateGithubPages } from './generators/github-pages.js';
import { renameWebApp } from './generators/app-name.js';
import { appLocales, isMultiLanguage } from './locales.js';
import { appNameProblem, DEFAULT_APP_NAME, isValidProjectName, type CliOptions } from './types.js';

const NX_CLEANUP_DIRS = ['apps', 'packages', 'backend', 'convex', 'supabase', 'templates', 'docs'];

/** Removes `path` if it is an Nx project.json; a missing file is fine. */
async function removeIfNxProjectFile(path: string): Promise<void> {
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch (err: unknown) {
    if (err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  // Only remove if it looks like an Nx project.json
  if (content.includes('nx/schemas/project-schema.json')) {
    await unlink(path);
  }
}

/**
 * Remove Nx-specific `project.json` files from the output directory: each
 * cleanup dir's own (convex/project.json sits at the top of convex/) and those
 * of its subdirectories (apps/web/project.json).
 *
 * Only `project.json` is removed (not nx.json or other Nx config files) because
 * the Turborepo workspace still uses some shared Nx-compatible tooling (like
 * generators that produce project.json). Removing the full Nx config would break
 * those generator templates. The root nx.json is not created in Turborepo mode.
 */
export async function removeNxProjectFiles(outDir: string): Promise<void> {
  for (const base of NX_CLEANUP_DIRS) {
    const baseDir = join(outDir, base);
    let entries: import('node:fs').Dirent[];
    try {
      entries = await readdir(baseDir, { withFileTypes: true });
    } catch (err: unknown) {
      if (err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
        continue;
      }
      throw err;
    }
    await removeIfNxProjectFile(join(baseDir, 'project.json'));
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      await removeIfNxProjectFile(join(baseDir, entry.name, 'project.json'));
    }
  }
}

export async function create(options: CliOptions): Promise<void> {
  const outDir = join(process.cwd(), options.projectName);

  // Validate incompatible option combinations
  if (options.framework === 'astro' && options.mobile === 'ionic') {
    throw new Error(
      'Ionic requires React and is not compatible with the Astro framework. ' +
      'Choose Next.js as the framework or set mobile to "none".',
    );
  }

  if (options.framework === 'astro' && options.mobile === 'expo') {
    throw new Error(
      'Expo requires React Native and is not compatible with the Astro framework. ' +
      'Choose Next.js as the framework or set mobile to "none".',
    );
  }

  if (options.framework === 'astro' && options.backend === 'convex') {
    throw new Error(
      'Convex currently requires React and is not compatible with the Astro framework. ' +
      'Choose Next.js as the framework or use Supabase/Prisma as the backend.',
    );
  }

  if (options.framework === 'astro' && options.packages.uiLib) {
    throw new Error(
      'The UI library package uses React and is not compatible with the Astro framework. ' +
      'Choose Next.js as the framework or deselect the UI library package.',
    );
  }

  if (options.framework === 'nextjs' && !options.packages.uiLib) {
    throw new Error(
      'The Next.js web template imports components from the @ui package (auth pages use ' +
      'AuthCard/Input/Button/FormAlert), so the UI library is required with Next.js. ' +
      'Include the UI package or choose Astro.',
    );
  }

  if (options.backend === 'convex' && !options.packages.emailLib) {
    throw new Error(
      'The Convex backend template sends transactional email through the email package ' +
      '(OTP verification, welcome, password reset), so the Email library is required with ' +
      'Convex. Include the email package or choose another backend.',
    );
  }

  if (isMultiLanguage(options) && (options.monorepo !== 'nx' || options.framework !== 'nextjs')) {
    throw new Error(
      `More than one locale (${appLocales(options).join(', ')}) needs the Nx + Next.js stack: the ` +
      'catalogs, locale routing, Tolgee sync and translation workflows are written only there. ' +
      'Choose --monorepo nx --framework nextjs, or a single locale.',
    );
  }

  if (options.deployment === 'github-pages') {
    const needs: string[] = [];
    if (options.monorepo !== 'nx') needs.push('--monorepo nx');
    if (options.framework !== 'nextjs') needs.push('--framework nextjs');
    if (options.backend !== 'none') needs.push('--backend none');
    if (options.payments !== 'none') needs.push('--payments none');
    if (options.observability !== 'none') needs.push('--observability none');
    if (needs.length > 0) {
      throw new Error(
        'GitHub Pages hands out plain files and runs no server, so the web app is a static export. ' +
        `Add ${needs.join(' ')}, or choose another deployment.`,
      );
    }
  }

  const appName = options.appName ?? DEFAULT_APP_NAME;
  const problem = appNameProblem(appName);
  if (problem) throw new Error(`Invalid app name "${appName}": ${problem}.`);

  if (options.preset === 'fullstack') {
    const violations: string[] = [];
    if (options.monorepo !== 'nx') violations.push(`monorepo must be "nx" (got "${options.monorepo}")`);
    if (options.framework !== 'nextjs') violations.push(`framework must be "nextjs" (got "${options.framework}")`);
    if (options.backend !== 'convex') violations.push(`backend must be "convex" (got "${options.backend}")`);
    if (options.mobile === 'expo') violations.push('mobile must be "ionic" or "none" (expo is not wired into the shared-library architecture)');
    if (violations.length > 0) {
      throw new Error(
        'The fullstack preset scaffolds the shared-library architecture, which is built on ' +
        `Nx + Next.js + Convex: ${violations.join('; ')}. Drop the conflicting override or the --preset flag.`,
      );
    }
  }

  if (!isValidProjectName(options.projectName)) {
    throw new Error(
      'Project name must start with a lowercase letter, contain only lowercase letters, numbers, hyphens, or underscores, and must not be a reserved name.',
    );
  }

  if (existsSync(outDir)) {
    throw new Error(`Output directory already exists: ${outDir}`);
  }

  // Scaffold into a temp directory so failures don't leave partial output
  const tempDir = await mkdtemp(join(tmpdir(), 'backbone-'));
  const spinner = clack.spinner();

  try {
    // Generator ordering contract — generators in later phases may depend on
    // artifacts created by earlier phases. DO NOT reorder without verifying
    // that each generator's preconditions are still met.
    //
    // 1. Monorepo — creates root package.json and workspace structure
    //    (ALL subsequent generators assume root package.json exists)
    // 2. Framework, Mobile, Packages — create app/package scaffolds
    // 3. Backend — mutates root package.json; must run after monorepo
    //    (then shared libs on the preset, then i18n with more than one
    //    locale: it copies the final en.json)
    // 4. CMS, Testing, Vitest, Deployment — independent of each other
    // 5. Always-on: GitHub Actions, README
    //    (then renameWebApp, which rewrites what all of the above wrote)
    // 6. Cleanup: removeNxProjectFiles (turborepo mode only)

    // Monorepo
    if (options.monorepo === 'nx') {
      spinner.start('Generating Nx workspace…');
      await generateNxWorkspace(options.projectName, tempDir, options);
      spinner.stop('Nx workspace created');
    } else {
      spinner.start('Generating Turborepo workspace…');
      await generateTurborepo(options.projectName, tempDir, options);
      spinner.stop('Turborepo workspace created');
    }

    // Framework
    if (options.framework === 'nextjs') {
      spinner.start('Generating Next.js app…');
      await generateNextjsApp(options.projectName, tempDir, options);
      spinner.stop('Next.js app created');
    } else {
      spinner.start('Generating Astro app…');
      await generateAstroApp(options.projectName, tempDir, options);
      spinner.stop('Astro app created');
    }

    // Mobile
    if (options.mobile === 'ionic') {
      spinner.start('Generating Ionic app…');
      await generateIonicApp(options.projectName, tempDir);
      spinner.stop('Ionic app created');
    } else if (options.mobile === 'expo') {
      spinner.start('Generating Expo app…');
      await generateExpo(options.projectName, tempDir, options);
      spinner.stop('Expo app created');
    }

    // Packages
    if (options.packages.uiLib) {
      spinner.start('Generating UI library…');
      await generateUiLib(options.projectName, tempDir);
      spinner.stop('UI library created');
    }

    if (options.packages.emailLib) {
      spinner.start('Generating Email library…');
      await generateEmailLib(options.projectName, tempDir);
      spinner.stop('Email library created');
    }

    if (options.packages.llmLib) {
      spinner.start('Generating LLM library…');
      await generateLlmLib(options.projectName, tempDir);
      spinner.stop('LLM library created');
    }

    // Backend
    if (options.backend === 'convex') {
      spinner.start('Generating Convex backend…');
      await generateConvex(options.projectName, tempDir, options);
      spinner.stop('Convex backend created');
    } else if (options.backend === 'supabase') {
      spinner.start('Generating Supabase backend…');
      await generateSupabase(options.projectName, tempDir, options);
      spinner.stop('Supabase backend created');
    } else if (options.backend === 'prisma') {
      spinner.start('Generating Prisma setup…');
      await generatePrisma(options.projectName, tempDir, options);
      spinner.stop('Prisma setup created');
    } else if (options.backend === 'drizzle') {
      spinner.start('Generating Drizzle ORM setup…');
      await generateDrizzle(options.projectName, tempDir, options);
      spinner.stop('Drizzle ORM setup created');
    } else if (options.backend !== 'none') {
      throw new Error(`Unsupported backend option: ${options.backend as string}`);
    }

    // Shared-library architecture (fullstack preset) — after the framework,
    // packages, and backend generators: it overlays apps/web + apps/mobile
    // files and re-points the auth pages at the features package.
    if (options.preset === 'fullstack') {
      spinner.start('Generating shared library architecture…');
      await generateSharedLibs(options.projectName, tempDir, options);
      spinner.stop('Shared libraries created');
    }

    // Languages beyond the source one — after the shared-library overlay,
    // whose en.json is the one each new catalog starts as a copy of. Before
    // the GitHub Actions generator, which writes the translation workflows
    // for the catalogs and the sync scripts it finds.
    if (isMultiLanguage(options)) {
      spinner.start('Generating languages and Tolgee sync…');
      await generateI18n(options.projectName, tempDir, options);
      spinner.stop('Languages and Tolgee sync created');
    }

    // CMS
    if (options.cms === 'sanity') {
      spinner.start('Generating Sanity CMS…');
      await generateSanity(options.projectName, tempDir, options);
      spinner.stop('Sanity CMS created');
    } else if (options.cms === 'contentful') {
      spinner.start('Generating Contentful CMS…');
      await generateContentful(options.projectName, tempDir, options);
      spinner.stop('Contentful CMS created');
    } else if (options.cms === 'strapi') {
      spinner.start('Generating Strapi CMS…');
      await generateStrapi(options.projectName, tempDir, options);
      spinner.stop('Strapi CMS created');
    }

    // E2E testing
    if (options.testing === 'cypress') {
      spinner.start('Generating Cypress setup…');
      await generateCypress(options.projectName, tempDir, options);
      spinner.stop('Cypress setup created');
    } else {
      spinner.start('Generating Playwright setup…');
      await generatePlaywright(options.projectName, tempDir, options);
      spinner.stop('Playwright setup created');
    }

    // Unit testing — one runner per repo. The Nx + Next.js path is fully
    // Jest-based (per-project jest.config.ts templates + jest deps in the
    // root package.json), so the root Vitest config is only emitted where
    // it is the actual runner: Turborepo workspaces and Astro apps.
    if (options.monorepo === 'turborepo' || options.framework === 'astro') {
      spinner.start('Generating Vitest config…');
      await generateVitest(options.projectName, tempDir);
      spinner.stop('Vitest config created');
    }

    // Deployment
    if (options.deployment === 'vercel') {
      spinner.start('Generating Vercel config…');
      await generateVercel(options.projectName, tempDir, options);
      spinner.stop('Vercel config created');
    } else if (options.deployment === 'netlify') {
      spinner.start('Generating Netlify config…');
      await generateNetlify(options.projectName, tempDir, options);
      spinner.stop('Netlify config created');
    } else if (options.deployment === 'cloudflare') {
      spinner.start('Generating Cloudflare config…');
      await generateCloudflare(options.projectName, tempDir, options);
      spinner.stop('Cloudflare config created');
    } else if (options.deployment === 'dokku') {
      spinner.start('Generating Dokku config…');
      await generateDokku(options.projectName, tempDir, options);
      spinner.stop('Dokku config created');
    } else if (options.deployment === 'github-pages') {
      spinner.start('Generating static export…');
      await generateGithubPages(options.projectName, tempDir, options);
      spinner.stop('Static export created');
    }

    // Payments
    if (options.payments === 'stripe') {
      spinner.start('Generating Stripe integration…');
      await generateStripe(options.projectName, tempDir, options);
      spinner.stop('Stripe integration created');
    }

    // Observability
    if (options.observability === 'sentry') {
      spinner.start('Generating Sentry config…');
      await generateSentry(options.projectName, tempDir, options);
      spinner.stop('Sentry config created');
    }

    // Local env (composed from all selected options, so it runs
    // after every option-specific generator).
    if (options.monorepo === 'nx' && options.framework === 'nextjs') {
      spinner.start('Generating env setup…');
      await generateEnvSetup(options.projectName, tempDir, options);
      spinner.stop('Env setup created');
    }

    // Always-on generators
    spinner.start('Generating GitHub Actions workflows…');
    await generateGithubActions(options.projectName, tempDir, options);
    spinner.stop('GitHub Actions workflows created');

    if (options.monorepo === 'nx' && options.framework === 'nextjs') {
      spinner.start('Generating docs scaffold…');
      await generateDocs(options.projectName, tempDir, options);
      spinner.stop('Docs scaffold created');
    }

    spinner.start('Generating README…');
    await generateReadme(options.projectName, tempDir, options);
    spinner.stop('README created');

    // The generators all write apps/web. Its own name comes last, so that it
    // reaches every file that names the app.
    if (appName !== DEFAULT_APP_NAME) {
      spinner.start('Naming the web app…');
      await renameWebApp(tempDir, appName);
      spinner.stop(`Web app is apps/${appName}`);
    }

    // Clean up Nx-specific project.json files in Turborepo mode
    if (options.monorepo === 'turborepo') {
      spinner.start('Cleaning up Nx artifacts…');
      await removeNxProjectFiles(tempDir);
      spinner.stop('Cleanup complete');
    }

    // All generators succeeded — move to final location.
    // existsSync guards against the common concurrent-creation case; rename error handling
    // catches the remaining race window (EEXIST/ENOTEMPTY) atomically.
    if (existsSync(outDir)) {
      throw new Error(`Output directory was created while scaffolding: ${outDir}`);
    }
    try {
      await rename(tempDir, outDir);
    } catch (renameErr) {
      const code = renameErr instanceof Error && 'code' in renameErr
        ? (renameErr as NodeJS.ErrnoException).code
        : undefined;
      if (code === 'EEXIST' || code === 'ENOTEMPTY') {
        throw new Error(`Output directory was created while scaffolding: ${outDir}`);
      } else if (code === 'EXDEV') {
        // EXDEV: cross-device rename not supported; fall back to recursive copy.
        // mkdir (without recursive) fails atomically with EEXIST if outDir was concurrently created.
        try {
          await mkdir(outDir);
        } catch (mkdirErr) {
          if (
            mkdirErr instanceof Error &&
            'code' in mkdirErr &&
            (mkdirErr as NodeJS.ErrnoException).code === 'EEXIST'
          ) {
            throw new Error(`Output directory was created while scaffolding: ${outDir}`);
          }
          throw mkdirErr;
        }
        // fs.promises.cp with recursive:true copies directory contents. Available since Node 16.7;
        // preserveTimestamps supported since Node 18.13. The project requires Node >=22.5 (see package.json engines).
        try {
          await cp(tempDir, outDir, { recursive: true, preserveTimestamps: true });
        } catch (cpErr) {
          await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
          throw cpErr;
        }
        await rm(tempDir, { recursive: true, force: true });
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    spinner.stop('Failed');
    // Clean up temp directory on failure
    await rm(tempDir, { recursive: true, force: true }).catch((e: unknown) => {
      const msg = `Failed to clean up temp directory: ${e instanceof Error ? e.message : String(e)}`;
      try { clack.log.warn(msg); } catch { console.warn(msg); }
    });
    const message = err instanceof Error ? err.message : String(err);
    clack.log.error(message);
    throw err;
  }

  clack.log.success(
    [
      `✅ Project "${options.projectName}" scaffolded successfully!`,
      '',
      'Next steps:',
      `  cd ${options.projectName}`,
      '  npm install',
      ...(options.backend === 'convex'
        ? [
            '  npm run db:setup -- --admin you@example.com   # local backend, keys, an admin',
            `  ${options.monorepo === 'nx' ? 'npx nx run convex:dev' : 'npx convex dev'}   # terminal 1 — backend + codegen`,
          ]
        : []),
      `  ${options.monorepo === 'nx' ? `npx nx serve ${appName}` : 'npx turbo dev'}`,
      // Every Nx scaffold pins opencastle as a devDependency; `--no` runs that
      // copy and never downloads another.
      ...(options.monorepo === 'nx'
        ? ['', 'Agent layer: run `npx --no opencastle init` to add skills/lessons/observability.']
        : []),
    ].join('\n'),
  );
}
