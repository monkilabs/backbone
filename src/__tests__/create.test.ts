import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CliOptions } from '../cli/types.js';

// Mock @clack/prompts before importing create
vi.mock('@clack/prompts', () => ({
  spinner: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
  log: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

// Mock all generator modules
vi.mock('../cli/generators/nx.js', () => ({
  generateNxWorkspace: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/nextjs.js', () => ({
  generateNextjsApp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/astro.js', () => ({
  generateAstroApp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/ionic.js', () => ({
  generateIonicApp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/ui-lib.js', () => ({
  generateUiLib: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/llm-lib.js', () => ({
  generateLlmLib: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/email-lib.js', () => ({
  generateEmailLib: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/convex.js', () => ({
  generateConvex: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/supabase.js', () => ({
  generateSupabase: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/prisma.js', () => ({
  generatePrisma: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/sanity.js', () => ({
  generateSanity: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/strapi.js', () => ({
  generateStrapi: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/cypress.js', () => ({
  generateCypress: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/playwright.js', () => ({
  generatePlaywright: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/contentful.js', () => ({
  generateContentful: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/turborepo.js', () => ({
  generateTurborepo: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/vitest.js', () => ({
  generateVitest: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/vercel.js', () => ({
  generateVercel: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/netlify.js', () => ({
  generateNetlify: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/github-actions.js', () => ({
  generateGithubActions: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/readme.js', () => ({
  generateReadme: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/shared-libs.js', () => ({
  generateSharedLibs: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/env-setup.js', () => ({
  generateEnvSetup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/docs.js', () => ({
  generateDocs: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/cloudflare.js', () => ({
  generateCloudflare: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/dokku.js', () => ({
  generateDokku: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/drizzle.js', () => ({
  generateDrizzle: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/expo.js', () => ({
  generateExpo: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/sentry.js', () => ({
  generateSentry: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/stripe.js', () => ({
  generateStripe: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/i18n.js', () => ({
  generateI18n: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => false),
}));
vi.mock('node:fs/promises', () => ({
  readdir: vi.fn().mockResolvedValue([]),
  readFile: vi.fn().mockResolvedValue(''),
  unlink: vi.fn().mockResolvedValue(undefined),
  mkdir: vi.fn().mockResolvedValue(undefined),
  mkdtemp: vi.fn().mockResolvedValue('/tmp/backbone-abc123'),
  rename: vi.fn().mockResolvedValue(undefined),
  rm: vi.fn().mockResolvedValue(undefined),
  cp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('node:os', () => ({
  tmpdir: vi.fn(() => '/tmp'),
}));

import { create } from '../cli/create.js';
import { generateNxWorkspace } from '../cli/generators/nx.js';
import { generateNextjsApp } from '../cli/generators/nextjs.js';
import { generateAstroApp } from '../cli/generators/astro.js';
import { generateIonicApp } from '../cli/generators/ionic.js';
import { generateUiLib } from '../cli/generators/ui-lib.js';
import { generateLlmLib } from '../cli/generators/llm-lib.js';
import { generateEmailLib } from '../cli/generators/email-lib.js';
import { generateConvex } from '../cli/generators/convex.js';
import { generateSupabase } from '../cli/generators/supabase.js';
import { generatePrisma } from '../cli/generators/prisma.js';
import { generateSanity } from '../cli/generators/sanity.js';
import { generateStrapi } from '../cli/generators/strapi.js';
import { generateCypress } from '../cli/generators/cypress.js';
import { generatePlaywright } from '../cli/generators/playwright.js';
import { generateContentful } from '../cli/generators/contentful.js';
import { generateTurborepo } from '../cli/generators/turborepo.js';
import { generateVitest } from '../cli/generators/vitest.js';
import { generateVercel } from '../cli/generators/vercel.js';
import { generateNetlify } from '../cli/generators/netlify.js';
import { generateGithubActions } from '../cli/generators/github-actions.js';
import { generateReadme } from '../cli/generators/readme.js';
import { generateCloudflare } from '../cli/generators/cloudflare.js';
import { generateDokku } from '../cli/generators/dokku.js';
import { generateDrizzle } from '../cli/generators/drizzle.js';
import { generateExpo } from '../cli/generators/expo.js';
import { generateSentry } from '../cli/generators/sentry.js';
import { generateStripe } from '../cli/generators/stripe.js';
import { generateSharedLibs } from '../cli/generators/shared-libs.js';
import { generateI18n } from '../cli/generators/i18n.js';

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'test-app',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'none',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'none',
    observability: 'none',
    ...overrides,
  };
}

describe('create()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('with backend: convex', () => {
    it('calls all non-backend generators exactly once', async () => {
      await create(makeOptions());

      expect(generateNxWorkspace).toHaveBeenCalledOnce();
      expect(generateNextjsApp).toHaveBeenCalledOnce();
      expect(generateIonicApp).toHaveBeenCalledOnce();
      expect(generateUiLib).toHaveBeenCalledOnce();
      expect(generateLlmLib).toHaveBeenCalledOnce();
      expect(generateEmailLib).toHaveBeenCalledOnce();
      expect(generateGithubActions).toHaveBeenCalledOnce();
      expect(generateReadme).toHaveBeenCalledOnce();
    });

    it('calls generateConvex exactly once', async () => {
      await create(makeOptions());
      expect(generateConvex).toHaveBeenCalledOnce();
    });

    it('does NOT call generateSupabase or generatePrisma', async () => {
      await create(makeOptions());
      expect(generateSupabase).not.toHaveBeenCalled();
      expect(generatePrisma).not.toHaveBeenCalled();
    });

    it('passes the project name and options to generators', async () => {
      const opts = makeOptions();
      await create(opts);
      expect(generateNxWorkspace).toHaveBeenCalledWith('test-app', expect.any(String), opts);
      expect(generateConvex).toHaveBeenCalledWith('test-app', expect.any(String), opts);
      expect(generateGithubActions).toHaveBeenCalledWith('test-app', expect.any(String), opts);
      expect(generateReadme).toHaveBeenCalledWith('test-app', expect.any(String), opts);
    });
  });

  describe('with backend: supabase', () => {
    it('calls generateSupabase exactly once', async () => {
      await create(makeOptions({ backend: 'supabase' }));
      expect(generateSupabase).toHaveBeenCalledOnce();
    });

    it('does NOT call generateConvex or generatePrisma', async () => {
      await create(makeOptions({ backend: 'supabase' }));
      expect(generateConvex).not.toHaveBeenCalled();
      expect(generatePrisma).not.toHaveBeenCalled();
    });

    it('calls all other generators exactly once', async () => {
      await create(makeOptions({ backend: 'supabase' }));

      expect(generateNxWorkspace).toHaveBeenCalledOnce();
      expect(generateNextjsApp).toHaveBeenCalledOnce();
      expect(generateIonicApp).toHaveBeenCalledOnce();
      expect(generateUiLib).toHaveBeenCalledOnce();
      expect(generateLlmLib).toHaveBeenCalledOnce();
      expect(generateEmailLib).toHaveBeenCalledOnce();
      expect(generateGithubActions).toHaveBeenCalledOnce();
      expect(generateReadme).toHaveBeenCalledOnce();
    });

    it('passes options to generateReadme', async () => {
      const opts = makeOptions({ backend: 'supabase' });
      await create(opts);
      expect(generateReadme).toHaveBeenCalledWith('test-app', expect.any(String), opts);
      expect(generateSupabase).toHaveBeenCalledWith('test-app', expect.any(String), opts);
    });
  });

  describe('with backend: prisma', () => {
    it('calls generatePrisma exactly once', async () => {
      await create(makeOptions({ backend: 'prisma' }));
      expect(generatePrisma).toHaveBeenCalledOnce();
    });

    it('does NOT call generateConvex or generateSupabase', async () => {
      await create(makeOptions({ backend: 'prisma' }));
      expect(generateConvex).not.toHaveBeenCalled();
      expect(generateSupabase).not.toHaveBeenCalled();
    });
  });

  describe('framework choice', () => {
    it('calls generateNextjsApp for framework: nextjs', async () => {
      await create(makeOptions({ framework: 'nextjs' }));
      expect(generateNextjsApp).toHaveBeenCalledOnce();
      expect(generateAstroApp).not.toHaveBeenCalled();
    });

    // It shapes the auth UI by the backend, so it needs the options.
    it('passes generateNextjsApp the options', async () => {
      const options = makeOptions({ framework: 'nextjs', backend: 'prisma', packages: { uiLib: true, emailLib: false, llmLib: false } });
      await create(options);
      expect(generateNextjsApp).toHaveBeenCalledWith('test-app', expect.any(String), options);
    });

    it('calls generateAstroApp for framework: astro', async () => {
      await create(makeOptions({ framework: 'astro', backend: 'supabase', mobile: 'none', packages: { uiLib: false, emailLib: true, llmLib: true } }));
      expect(generateAstroApp).toHaveBeenCalledOnce();
      expect(generateNextjsApp).not.toHaveBeenCalled();
    });

    it('rejects astro + ionic combo', async () => {
      const p = create(makeOptions({ framework: 'astro', mobile: 'ionic' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Ionic requires React');
    });

    it('rejects astro + convex combo', async () => {
      const p = create(makeOptions({ framework: 'astro', backend: 'convex', mobile: 'none' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Convex currently requires React');
    });
  });

  describe('cms choice', () => {
    it('calls generateSanity for cms: sanity', async () => {
      await create(makeOptions({ cms: 'sanity' }));
      expect(generateSanity).toHaveBeenCalledOnce();
      expect(generateStrapi).not.toHaveBeenCalled();
    });

    it('calls generateStrapi for cms: strapi', async () => {
      await create(makeOptions({ cms: 'strapi' }));
      expect(generateStrapi).toHaveBeenCalledOnce();
      expect(generateSanity).not.toHaveBeenCalled();
    });

    it('calls generateContentful for cms: contentful', async () => {
      await create(makeOptions({ cms: 'contentful' }));
      expect(generateContentful).toHaveBeenCalledOnce();
      expect(generateSanity).not.toHaveBeenCalled();
      expect(generateStrapi).not.toHaveBeenCalled();
    });

    it('calls neither CMS generator for cms: none', async () => {
      await create(makeOptions({ cms: 'none' }));
      expect(generateSanity).not.toHaveBeenCalled();
      expect(generateStrapi).not.toHaveBeenCalled();
      expect(generateContentful).not.toHaveBeenCalled();
    });
  });

  describe('testing choice', () => {
    it('calls generateCypress for testing: cypress', async () => {
      await create(makeOptions({ testing: 'cypress' }));
      expect(generateCypress).toHaveBeenCalledOnce();
      expect(generatePlaywright).not.toHaveBeenCalled();
    });

    it('calls generatePlaywright for testing: playwright', async () => {
      await create(makeOptions({ testing: 'playwright' }));
      expect(generatePlaywright).toHaveBeenCalledOnce();
      expect(generateCypress).not.toHaveBeenCalled();
    });
  });

  describe('mobile choice', () => {
    it('calls generateIonicApp for mobile: ionic', async () => {
      await create(makeOptions({ mobile: 'ionic' }));
      expect(generateIonicApp).toHaveBeenCalledOnce();
    });

    it('does NOT call generateIonicApp for mobile: none', async () => {
      await create(makeOptions({ mobile: 'none' }));
      expect(generateIonicApp).not.toHaveBeenCalled();
    });
  });

  describe('packages', () => {
    it('rejects nextjs without the UI library (web template imports @ui)', async () => {
      await expect(
        create(makeOptions({ packages: { uiLib: false, emailLib: true, llmLib: true } })),
      ).rejects.toThrow(/UI library is required with Next\.js/);
      expect(generateUiLib).not.toHaveBeenCalled();
      expect(generateNxWorkspace).not.toHaveBeenCalled();
    });

    it('skips UI library for astro when packages.uiLib is false', async () => {
      await create(makeOptions({
        framework: 'astro',
        backend: 'supabase',
        mobile: 'none',
        packages: { uiLib: false, emailLib: true, llmLib: true },
      }));
      expect(generateUiLib).not.toHaveBeenCalled();
    });

    it('rejects convex without the email library (backend sends transactional email)', async () => {
      await expect(
        create(makeOptions({ packages: { uiLib: true, emailLib: false, llmLib: true } })),
      ).rejects.toThrow(/Email library is required with Convex/);
      expect(generateNxWorkspace).not.toHaveBeenCalled();
    });

    it('skips email library for non-convex backends when packages.emailLib is false', async () => {
      await create(makeOptions({
        backend: 'supabase',
        packages: { uiLib: true, emailLib: false, llmLib: true },
      }));
      expect(generateEmailLib).not.toHaveBeenCalled();
    });

    it('skips LLM library when packages.llmLib is false', async () => {
      await create(makeOptions({ packages: { uiLib: true, emailLib: true, llmLib: false } }));
      expect(generateLlmLib).not.toHaveBeenCalled();
    });
  });

  describe('monorepo choice', () => {
    it('calls generateNxWorkspace for monorepo: nx', async () => {
      await create(makeOptions({ monorepo: 'nx' }));
      expect(generateNxWorkspace).toHaveBeenCalledOnce();
      expect(generateTurborepo).not.toHaveBeenCalled();
    });

    it('calls generateTurborepo for monorepo: turborepo', async () => {
      await create(makeOptions({ monorepo: 'turborepo' }));
      expect(generateTurborepo).toHaveBeenCalledOnce();
      expect(generateNxWorkspace).not.toHaveBeenCalled();
    });
  });

  describe('deployment choice', () => {
    it('calls generateVercel for deployment: vercel', async () => {
      await create(makeOptions({ deployment: 'vercel' }));
      expect(generateVercel).toHaveBeenCalledOnce();
      expect(generateNetlify).not.toHaveBeenCalled();
    });

    it('calls generateNetlify for deployment: netlify', async () => {
      await create(makeOptions({ deployment: 'netlify' }));
      expect(generateNetlify).toHaveBeenCalledOnce();
      expect(generateVercel).not.toHaveBeenCalled();
    });

    it('calls neither deployment generator for deployment: none', async () => {
      await create(makeOptions({ deployment: 'none' }));
      expect(generateVercel).not.toHaveBeenCalled();
      expect(generateNetlify).not.toHaveBeenCalled();
    });
  });

  describe('vitest', () => {
    it('skips the root vitest config on the Jest-based nx + nextjs path', async () => {
      await create(makeOptions());
      expect(generateVitest).not.toHaveBeenCalled();
    });

    it('generates vitest config for turborepo workspaces', async () => {
      await create(makeOptions({ monorepo: 'turborepo' }));
      expect(generateVitest).toHaveBeenCalledOnce();
    });

    it('generates vitest config for astro apps', async () => {
      await create(makeOptions({
        framework: 'astro',
        backend: 'supabase',
        mobile: 'none',
        packages: { uiLib: false, emailLib: false, llmLib: false },
      }));
      expect(generateVitest).toHaveBeenCalledOnce();
    });
  });

  describe('fullstack preset', () => {
    it('generates the shared-library architecture', async () => {
      const opts = makeOptions({ preset: 'fullstack', deployment: 'dokku', payments: 'stripe' });
      await create(opts);
      expect(generateSharedLibs).toHaveBeenCalledWith('test-app', expect.any(String), opts);
    });

    it('does NOT generate shared libraries without the preset', async () => {
      await create(makeOptions());
      expect(generateSharedLibs).not.toHaveBeenCalled();
    });

    it('rejects preset overrides that break the architecture', async () => {
      await expect(
        create(makeOptions({
          preset: 'fullstack',
          backend: 'supabase',
        })),
      ).rejects.toThrow(/backend must be "convex"/);
      expect(generateNxWorkspace).not.toHaveBeenCalled();
    });

    it('allows disabling mobile within the preset', async () => {
      await create(makeOptions({ preset: 'fullstack', mobile: 'none' }));
      expect(generateSharedLibs).toHaveBeenCalledOnce();
      expect(generateIonicApp).not.toHaveBeenCalled();
    });
  });

  describe('languages', () => {
    it('writes no extra language for the default single locale', async () => {
      await create(makeOptions());
      await create(makeOptions({ projectName: 'one-lang', locales: ['en'] }));
      expect(generateI18n).not.toHaveBeenCalled();
    });

    it('adds the languages after the preset overlay and before the workflows', async () => {
      const opts = makeOptions({ preset: 'fullstack', locales: ['en', 'cs'] });
      await create(opts);
      expect(generateI18n).toHaveBeenCalledWith('test-app', expect.any(String), opts);
      const order = (fn: unknown) => vi.mocked(fn as () => void).mock.invocationCallOrder[0];
      expect(order(generateSharedLibs)).toBeLessThan(order(generateI18n));
      expect(order(generateI18n)).toBeLessThan(order(generateGithubActions));
    });

    it('rejects more than one locale off Nx + Next.js, before writing anything', async () => {
      await expect(create(makeOptions({ monorepo: 'turborepo', locales: ['en', 'cs'] }))).rejects.toThrow(
        /More than one locale \(en, cs\) needs the Nx \+ Next.js stack/,
      );
      await expect(
        create(makeOptions({
          framework: 'astro',
          backend: 'supabase',
          mobile: 'none',
          packages: { uiLib: false, emailLib: false, llmLib: false },
          locales: ['en', 'cs'],
        })),
      ).rejects.toThrow(/needs the Nx \+ Next.js stack/);
      expect(generateNxWorkspace).not.toHaveBeenCalled();
      expect(generateTurborepo).not.toHaveBeenCalled();
      expect(generateI18n).not.toHaveBeenCalled();
    });
  });

  describe('error propagation', () => {
    it('rethrows errors from generators', async () => {
      const boom = new Error('nx exploded');
      vi.mocked(generateNxWorkspace).mockRejectedValueOnce(boom);

      await expect(create(makeOptions())).rejects.toThrow('nx exploded');
    });

    it('stops calling subsequent generators after a failure', async () => {
      vi.mocked(generateNxWorkspace).mockRejectedValueOnce(new Error('fail'));

      await expect(create(makeOptions())).rejects.toThrow();
      expect(generateNextjsApp).not.toHaveBeenCalled();
    });

    it('rethrows errors from the backend generator', async () => {
      const err = new Error('convex failed');
      vi.mocked(generateConvex).mockRejectedValueOnce(err);

      await expect(create(makeOptions())).rejects.toThrow('convex failed');
    });
  });

  describe('EXDEV fallback', () => {
    it('falls back to cp + rm when rename throws EXDEV', async () => {
      const { rename, cp, rm } = await import('node:fs/promises');
      const exdevErr = Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      vi.mocked(rename).mockRejectedValueOnce(exdevErr);

      await create(makeOptions());

      expect(cp).toHaveBeenCalledWith(
        '/tmp/backbone-abc123',
        expect.stringContaining('test-app'),
        { recursive: true, preserveTimestamps: true },
      );
      // rm is called to clean up the tempDir after cp
      expect(rm).toHaveBeenCalledWith(
        '/tmp/backbone-abc123',
        { recursive: true, force: true },
      );
    });

    it('rethrows non-EXDEV rename errors', async () => {
      const { rename } = await import('node:fs/promises');
      const permErr = Object.assign(new Error('EPERM'), { code: 'EPERM' });
      vi.mocked(rename).mockRejectedValueOnce(permErr);

      await expect(create(makeOptions())).rejects.toThrow('EPERM');
    });

    it('throws when EXDEV mkdir fails with EEXIST (concurrent creation)', async () => {
      const { rename, mkdir } = await import('node:fs/promises');
      const exdevErr = Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      vi.mocked(rename).mockRejectedValueOnce(exdevErr);
      const eexistErr = Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
      vi.mocked(mkdir).mockRejectedValueOnce(eexistErr);

      const p = create(makeOptions());
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Output directory was created while scaffolding');
    });
  });

  describe('rename EEXIST handling', () => {
    it('throws clear error when rename fails with EEXIST', async () => {
      const { rename } = await import('node:fs/promises');
      const eexistErr = Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
      vi.mocked(rename).mockRejectedValueOnce(eexistErr);

      const p = create(makeOptions());
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Output directory was created while scaffolding');
    });

    it('throws clear error when rename fails with ENOTEMPTY', async () => {
      const { rename } = await import('node:fs/promises');
      const enotemptyErr = Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' });
      vi.mocked(rename).mockRejectedValueOnce(enotemptyErr);

      const p = create(makeOptions());
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Output directory was created while scaffolding');
    });
  });

  describe('EXDEV cp failure rollback', () => {
    it('removes partial outDir when cp fails during EXDEV fallback', async () => {
      const { rename, cp, rm } = await import('node:fs/promises');
      const exdevErr = Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      vi.mocked(rename).mockRejectedValueOnce(exdevErr);
      vi.mocked(cp).mockRejectedValueOnce(new Error('cp failed'));

      await expect(create(makeOptions())).rejects.toThrow('cp failed');

      // rm should be called to clean up the partial outDir
      expect(rm).toHaveBeenCalledWith(
        expect.stringContaining('test-app'),
        { recursive: true, force: true },
      );
    });
  });

  describe('spinner on error', () => {
    it('stops the spinner when a generator throws', async () => {
      const clack = await import('@clack/prompts');
      const stopFn = vi.fn();
      vi.mocked(clack.spinner).mockReturnValue({ start: vi.fn(), stop: stopFn, message: vi.fn() } as unknown as ReturnType<typeof clack.spinner>);
      vi.mocked(generateNxWorkspace).mockRejectedValueOnce(new Error('boom'));

      await expect(create(makeOptions())).rejects.toThrow('boom');
      expect(stopFn).toHaveBeenCalledWith('Failed');
    });
  });

  describe('temp dir cleanup on failure', () => {
    it('removes temp directory when a generator throws', async () => {
      const { rm } = await import('node:fs/promises');
      vi.mocked(generateNxWorkspace).mockRejectedValueOnce(new Error('boom'));

      await expect(create(makeOptions())).rejects.toThrow('boom');

      expect(rm).toHaveBeenCalledWith(
        '/tmp/backbone-abc123',
        { recursive: true, force: true },
      );
    });

    it('does not leave partial output in the final directory', async () => {
      const { cp, rename } = await import('node:fs/promises');
      vi.mocked(generateNextjsApp).mockRejectedValueOnce(new Error('fail'));

      await expect(create(makeOptions())).rejects.toThrow('fail');

      // rename and cp should never have been called (failure before move phase)
      expect(rename).not.toHaveBeenCalled();
      expect(cp).not.toHaveBeenCalled();
    });
  });

  describe('concurrent outDir creation guard', () => {
    it('throws if outDir appears after initial check', async () => {
      const { existsSync } = await import('node:fs');
      // First call (initial check) returns false, second call (pre-rename check) returns true
      vi.mocked(existsSync)
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(true);

      const p = create(makeOptions());
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Output directory was created while scaffolding');
    });
  });

  describe('validation', () => {
    it('rejects project names with dots', async () => {
      const p = create(makeOptions({ projectName: 'my.project' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Project name must start with a lowercase letter');
    });

    it('rejects project names starting with a number', async () => {
      const p = create(makeOptions({ projectName: '1bad' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Project name must start with a lowercase letter');
    });

    it('rejects project names with uppercase', async () => {
      const p = create(makeOptions({ projectName: 'MyApp' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Project name must start with a lowercase letter');
    });

    it('accepts valid project names with hyphens and underscores', async () => {
      await expect(create(makeOptions({ projectName: 'my-app_v2' }))).resolves.toBeUndefined();
    });

    it('rejects astro + uiLib combo', async () => {
      const p = create(makeOptions({ framework: 'astro', backend: 'supabase', mobile: 'none', packages: { uiLib: true, emailLib: true, llmLib: true } }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('UI library package uses React');
    });

    it('rejects when output directory already exists', async () => {
      const { existsSync } = await import('node:fs');
      vi.mocked(existsSync).mockReturnValueOnce(true);

      const p = create(makeOptions());
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('Output directory already exists');
    });

    it('rejects reserved project names', async () => {
      const p = create(makeOptions({ projectName: 'node_modules' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('must not be a reserved name');
    });

    it('rejects reserved name: dist', async () => {
      const p = create(makeOptions({ projectName: 'dist' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('must not be a reserved name');
    });

    it('rejects reserved name: test', async () => {
      const p = create(makeOptions({ projectName: 'test' }));
      await expect(p).rejects.toBeInstanceOf(Error);
      await expect(p).rejects.toThrow('must not be a reserved name');
    });
  });

  describe('removeNxProjectFiles (via turborepo mode)', () => {
    it('calls readdir to scan for project.json files in turborepo mode', async () => {
      const { readdir } = await import('node:fs/promises');
      await create(makeOptions({ monorepo: 'turborepo' }));
      // removeNxProjectFiles scans NX_CLEANUP_DIRS
      expect(readdir).toHaveBeenCalled();
    });

    it('does NOT call readdir cleanup dirs in nx mode', async () => {
      const { readdir } = await import('node:fs/promises');
      vi.mocked(readdir).mockClear();
      await create(makeOptions({ monorepo: 'nx' }));
      // In nx mode, removeNxProjectFiles is not called
      expect(readdir).not.toHaveBeenCalled();
    });
  });

  describe('payments choice', () => {
    it('calls generateStripe for payments: stripe', async () => {
      await create(makeOptions({ payments: 'stripe' }));
      expect(generateStripe).toHaveBeenCalledOnce();
    });

    it('does NOT call generateStripe for payments: none', async () => {
      await create(makeOptions({ payments: 'none' }));
      expect(generateStripe).not.toHaveBeenCalled();
    });
  });

  describe('observability choice', () => {
    it('calls generateSentry for observability: sentry', async () => {
      await create(makeOptions({ observability: 'sentry' }));
      expect(generateSentry).toHaveBeenCalledOnce();
    });

    it('does NOT call generateSentry for observability: none', async () => {
      await create(makeOptions({ observability: 'none' }));
      expect(generateSentry).not.toHaveBeenCalled();
    });
  });

  describe('deployment: cloudflare', () => {
    it('calls generateCloudflare for deployment: cloudflare', async () => {
      await create(makeOptions({ deployment: 'cloudflare' }));
      expect(generateCloudflare).toHaveBeenCalledOnce();
    });
  });

  describe('deployment: dokku', () => {
    it('calls generateDokku for deployment: dokku', async () => {
      await create(makeOptions({ deployment: 'dokku' }));
      expect(generateDokku).toHaveBeenCalledOnce();
    });
  });

  describe('backend: drizzle', () => {
    it('calls generateDrizzle for backend: drizzle', async () => {
      await create(makeOptions({ backend: 'drizzle' }));
      expect(generateDrizzle).toHaveBeenCalledOnce();
    });

    it('does NOT call generateConvex, generateSupabase, or generatePrisma', async () => {
      await create(makeOptions({ backend: 'drizzle' }));
      expect(generateConvex).not.toHaveBeenCalled();
      expect(generateSupabase).not.toHaveBeenCalled();
      expect(generatePrisma).not.toHaveBeenCalled();
    });
  });

  describe('mobile: expo', () => {
    it('calls generateExpo for mobile: expo', async () => {
      await create(makeOptions({ mobile: 'expo' }));
      expect(generateExpo).toHaveBeenCalledOnce();
    });

    it('does NOT call generateIonicApp for mobile: expo', async () => {
      await create(makeOptions({ mobile: 'expo' }));
      expect(generateIonicApp).not.toHaveBeenCalled();
    });

    it('rejects astro + expo combo', async () => {
      const p = create(makeOptions({ framework: 'astro', mobile: 'expo', backend: 'supabase', packages: { uiLib: false, emailLib: true, llmLib: true } }));
      await expect(p).rejects.toThrow('Expo requires React Native');
    });
  });
});
