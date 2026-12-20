import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as clack from '@clack/prompts';

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  select: vi.fn(),
  multiselect: vi.fn(),
  text: vi.fn(),
  isCancel: vi.fn().mockReturnValue(false),
  cancel: vi.fn(),
}));

import { collectOptions } from '../cli/prompts.js';

function mockAllSelects(overrides: {
  monorepo?: string;
  framework?: string;
  backend?: string;
  cms?: string;
  testing?: string;
  deployment?: string;
  mobile?: string;
  packages?: string[];
  payments?: string;
  observability?: string;
} = {}) {
  const selectMock = vi.mocked(clack.select);
  const fw = overrides.framework ?? 'nextjs';
  selectMock
    .mockResolvedValueOnce((overrides.monorepo ?? 'nx') as never)
    .mockResolvedValueOnce(fw as never)
    .mockResolvedValueOnce((overrides.backend ?? 'convex') as never)
    .mockResolvedValueOnce((overrides.cms ?? 'none') as never)
    .mockResolvedValueOnce((overrides.testing ?? 'playwright') as never)
    .mockResolvedValueOnce((overrides.deployment ?? 'none') as never);

  // Mobile prompt is skipped when framework is astro
  if (fw !== 'astro') {
    selectMock.mockResolvedValueOnce((overrides.mobile ?? 'ionic') as never);
  }

  vi.mocked(clack.multiselect).mockResolvedValueOnce(
    (overrides.packages ?? ['uiLib', 'emailLib', 'llmLib']) as never,
  );

  selectMock
    .mockResolvedValueOnce((overrides.payments ?? 'none') as never)
    .mockResolvedValueOnce((overrides.observability ?? 'none') as never);
}

describe('collectOptions()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(clack.isCancel).mockReturnValue(false);
    // The languages prompt, asked on Nx + Next.js: Enter on its initial value.
    vi.mocked(clack.text).mockResolvedValue('en');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('happy path — default choices', () => {
    it('resolves with full CliOptions', async () => {
      mockAllSelects();
      const result = await collectOptions('my-app');
      expect(result).toEqual({
        projectName: 'my-app',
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
        locales: ['en'],
      });
    });

    it('calls clack.intro() exactly once', async () => {
      mockAllSelects();
      await collectOptions('my-app');
      expect(clack.intro).toHaveBeenCalledOnce();
    });

    it('calls clack.outro() exactly once', async () => {
      mockAllSelects();
      await collectOptions('my-app');
      expect(clack.outro).toHaveBeenCalledOnce();
    });
  });

  describe('happy path — alternative choices', () => {
    it('resolves with astro + supabase + sanity + cypress', async () => {
      mockAllSelects({
        monorepo: 'turborepo',
        framework: 'astro',
        backend: 'supabase',
        cms: 'sanity',
        testing: 'cypress',
        deployment: 'vercel',
        mobile: 'none',
        packages: ['uiLib'],
      });
      const result = await collectOptions('my-app');
      expect(result).toEqual({
        projectName: 'my-app',
        monorepo: 'turborepo',
        framework: 'astro',
        backend: 'supabase',
        cms: 'sanity',
        testing: 'cypress',
        deployment: 'vercel',
        mobile: 'none',
        packages: { uiLib: true, emailLib: false, llmLib: false },
        payments: 'none',
        observability: 'none',
        locales: ['en'],
      });
    });

    it('preserves the passed projectName unchanged', async () => {
      mockAllSelects();
      const result = await collectOptions('cool-project');
      expect(result.projectName).toBe('cool-project');
    });
  });

  describe('cancellation', () => {
    it('throws CancelledError when user cancels', async () => {
      const cancelSymbol = Symbol('cancel');
      vi.mocked(clack.select).mockResolvedValue(cancelSymbol as never);
      vi.mocked(clack.isCancel).mockReturnValue(true);

      const { CancelledError } = await import('../cli/types.js');
      await expect(collectOptions('my-app')).rejects.toThrow(CancelledError);
    });

    it('calls clack.cancel() with a message before exiting', async () => {
      const cancelSymbol = Symbol('cancel');
      vi.mocked(clack.select).mockResolvedValue(cancelSymbol as never);
      vi.mocked(clack.isCancel).mockReturnValue(true);

      vi.spyOn(process, 'exit').mockImplementation((() => {
        throw new Error('exit');
      }) as never);

      await expect(collectOptions('my-app')).rejects.toThrow();
      expect(clack.cancel).toHaveBeenCalledOnce();
    });
  });

  describe('astro framework filtering', () => {
    it('excludes convex from backend options when framework is astro', async () => {
      mockAllSelects({
        framework: 'astro',
        backend: 'supabase',
        mobile: 'none',
        packages: [],
      });
      const result = await collectOptions('my-app');
      expect(result.framework).toBe('astro');
      expect(result.backend).toBe('supabase');
      // Verify select was called for backend with options NOT including convex
      const selectCalls = vi.mocked(clack.select).mock.calls;
      // 3rd call is backend (monorepo=0, framework=1, backend=2)
      const backendCall = selectCalls[2];
      const backendOpts = (backendCall[0] as { options: { value: string }[] }).options;
      expect(backendOpts.map((o: { value: string }) => o.value)).not.toContain('convex');
    });

    it('skips mobile prompt when framework is astro', async () => {
      mockAllSelects({
        framework: 'astro',
        backend: 'supabase',
        mobile: 'none',
        packages: [],
      });
      const result = await collectOptions('my-app');
      expect(result.mobile).toBe('none');
      // With astro: select is called 8 times (monorepo, framework, backend, cms, testing, deployment, payments, observability)
      // Without astro: select is called 9 times (+ mobile)
      expect(vi.mocked(clack.select)).toHaveBeenCalledTimes(8);
    });

    it('excludes uiLib from package options when framework is astro', async () => {
      mockAllSelects({
        framework: 'astro',
        backend: 'supabase',
        mobile: 'none',
        packages: ['emailLib'],
      });
      const result = await collectOptions('my-app');
      expect(result.packages.uiLib).toBe(false);
      const mselectCalls = vi.mocked(clack.multiselect).mock.calls;
      const pkgOpts = (mselectCalls[0][0] as { options: { value: string }[] }).options;
      expect(pkgOpts.map((o: { value: string }) => o.value)).not.toContain('uiLib');
    });
  });

  describe('languages', () => {
    it('asks on Nx + Next.js and returns the canonical list, default first', async () => {
      mockAllSelects();
      vi.mocked(clack.text).mockResolvedValueOnce('cs, EN');
      const result = await collectOptions('my-app');
      expect(clack.text).toHaveBeenCalledOnce();
      expect(result.locales).toEqual(['cs', 'en']);
    });

    it('offers en, and refuses an answer without it before it is submitted', async () => {
      mockAllSelects();
      await collectOptions('my-app');
      const [prompt] = vi.mocked(clack.text).mock.calls[0];
      expect(prompt.initialValue).toBe('en');
      expect(prompt.validate?.('en,cs')).toBeUndefined();
      expect(prompt.validate?.('cs')).toMatch(/Include en/);
      expect(prompt.validate?.('en,c$')).toMatch(/not a locale tag/);
    });

    it('is not asked off Nx + Next.js, where only one language is wired', async () => {
      mockAllSelects({ monorepo: 'turborepo' });
      expect((await collectOptions('my-app')).locales).toEqual(['en']);
      mockAllSelects({ framework: 'astro', backend: 'supabase', mobile: 'none', packages: [] });
      expect((await collectOptions('my-app')).locales).toEqual(['en']);
      expect(clack.text).not.toHaveBeenCalled();
    });

    it('is asked in a session that answers another question, even with most options flagged', async () => {
      vi.mocked(clack.select).mockResolvedValueOnce('none' as never);
      const result = await collectOptions('my-app', {
        monorepo: 'nx',
        framework: 'nextjs',
        backend: 'convex',
        cms: 'none',
        testing: 'playwright',
        deployment: 'dokku',
        mobile: 'ionic',
        packages: { uiLib: true, emailLib: true, llmLib: true },
        payments: 'stripe',
      });
      expect(clack.text).toHaveBeenCalledOnce();
      expect(result.locales).toEqual(['en']);
    });

    it('is not asked when --locales gave the list', async () => {
      mockAllSelects();
      const result = await collectOptions('my-app', { locales: ['en', 'de'] });
      expect(clack.text).not.toHaveBeenCalled();
      expect(result.locales).toEqual(['en', 'de']);
    });

    it('throws CancelledError when the languages prompt is cancelled', async () => {
      mockAllSelects();
      const cancelSymbol = Symbol('cancel');
      vi.mocked(clack.text).mockResolvedValueOnce(cancelSymbol as never);
      vi.mocked(clack.isCancel).mockImplementation((value) => value === cancelSymbol);
      const { CancelledError } = await import('../cli/types.js');
      await expect(collectOptions('my-app')).rejects.toThrow(CancelledError);
    });
  });

  describe('provided options (CLI flags / preset)', () => {
    it('skips prompts whose values are provided', async () => {
      // Everything provided except observability → exactly one select fires.
      vi.mocked(clack.select).mockResolvedValueOnce('none' as never);

      const result = await collectOptions('my-app', {
        monorepo: 'nx',
        framework: 'nextjs',
        backend: 'convex',
        cms: 'none',
        testing: 'playwright',
        deployment: 'dokku',
        mobile: 'ionic',
        packages: { uiLib: true, emailLib: true, llmLib: true },
        payments: 'stripe',
      });

      expect(vi.mocked(clack.select)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(clack.multiselect)).not.toHaveBeenCalled();
      expect(result.deployment).toBe('dokku');
      expect(result.payments).toBe('stripe');
      expect(result.observability).toBe('none');
    });

    it('fires no prompts when everything is provided and marks the preset', async () => {
      const result = await collectOptions('my-app', {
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
        preset: 'fullstack',
      });

      expect(vi.mocked(clack.select)).not.toHaveBeenCalled();
      expect(vi.mocked(clack.multiselect)).not.toHaveBeenCalled();
      // A run that flags every option is a script: no languages question, the default.
      expect(vi.mocked(clack.text)).not.toHaveBeenCalled();
      expect(result.locales).toEqual(['en']);
      expect(result.preset).toBe('fullstack');
      expect(result.projectName).toBe('my-app');
    });

    it('omits the preset field when none was provided', async () => {
      mockAllSelects();
      const result = await collectOptions('my-app');
      expect('preset' in result).toBe(false);
    });
  });
});
