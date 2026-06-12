import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as clack from '@clack/prompts';

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  select: vi.fn(),
  multiselect: vi.fn(),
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
        deployment: 'coolify',
        mobile: 'ionic',
        packages: { uiLib: true, emailLib: true, llmLib: true },
        payments: 'stripe',
      });

      expect(vi.mocked(clack.select)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(clack.multiselect)).not.toHaveBeenCalled();
      expect(result.deployment).toBe('coolify');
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
        deployment: 'coolify',
        mobile: 'ionic',
        packages: { uiLib: true, emailLib: true, llmLib: true },
        payments: 'stripe',
        observability: 'none',
        preset: 'monkilabs',
      });

      expect(vi.mocked(clack.select)).not.toHaveBeenCalled();
      expect(vi.mocked(clack.multiselect)).not.toHaveBeenCalled();
      expect(result.preset).toBe('monkilabs');
      expect(result.projectName).toBe('my-app');
    });

    it('omits the preset field when none was provided', async () => {
      mockAllSelects();
      const result = await collectOptions('my-app');
      expect('preset' in result).toBe(false);
    });
  });
});
