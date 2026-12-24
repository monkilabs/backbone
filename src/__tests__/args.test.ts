import { describe, it, expect } from 'vitest';
import { parseCliArgs, resolveNonInteractiveOptions, UsageError } from '../cli/args.js';
import { PRESETS } from '../cli/types.js';

describe('parseCliArgs()', () => {
  it('returns the positional as projectName with empty provided options', () => {
    const parsed = parseCliArgs(['my-app']);
    expect(parsed.projectName).toBe('my-app');
    expect(parsed.provided).toEqual({});
    expect(parsed.nonInteractive).toBe(false);
    expect(parsed.help).toBe(false);
  });

  it('returns projectName undefined when no positional is given', () => {
    const parsed = parseCliArgs([]);
    expect(parsed.projectName).toBeUndefined();
  });

  describe('--setup-db', () => {
    it('is off unless given', () => {
      expect(parseCliArgs(['my-app']).setupDb).toBeNull();
    });

    it('carries --admin with it, trimmed', () => {
      expect(parseCliArgs(['my-app', '--setup-db']).setupDb).toEqual({});
      expect(parseCliArgs(['my-app', '--setup-db', '--admin', ' ada@example.com ']).setupDb).toEqual({ admin: 'ada@example.com' });
    });

    it('refuses --admin without --setup-db, or one that is not an email', () => {
      expect(() => parseCliArgs(['my-app', '--admin', 'ada@example.com'])).toThrow(UsageError);
      expect(() => parseCliArgs(['my-app', '--setup-db', '--admin', 'ada'])).toThrow(/expected an email address/);
    });
  });

  it('sets help for -h / --help', () => {
    expect(parseCliArgs(['--help']).help).toBe(true);
    expect(parseCliArgs(['-h']).help).toBe(true);
  });

  describe('enum flags', () => {
    it('collects valid enum flags into provided', () => {
      const parsed = parseCliArgs([
        'my-app',
        '--monorepo', 'turborepo',
        '--framework', 'astro',
        '--backend', 'supabase',
        '--deployment', 'netlify',
      ]);
      expect(parsed.provided).toEqual({
        monorepo: 'turborepo',
        framework: 'astro',
        backend: 'supabase',
        deployment: 'netlify',
      });
      expect(parsed.nonInteractive).toBe(false);
    });

    it('takes no backend, and GitHub Pages as the host', () => {
      expect(parseCliArgs(['my-site', '--backend', 'none', '--deployment', 'github-pages']).provided).toEqual({
        backend: 'none',
        deployment: 'github-pages',
      });
    });

    it('throws UsageError for an invalid enum value', () => {
      expect(() => parseCliArgs(['my-app', '--backend', 'mongodb'])).toThrow(UsageError);
      expect(() => parseCliArgs(['my-app', '--backend', 'mongodb'])).toThrow(/--backend/);
    });

    it('throws UsageError for an unknown flag', () => {
      expect(() => parseCliArgs(['my-app', '--bogus', 'x'])).toThrow(UsageError);
    });

    it('throws UsageError for extra positionals', () => {
      expect(() => parseCliArgs(['my-app', 'second-app'])).toThrow(UsageError);
    });
  });

  describe('--packages', () => {
    it('parses comma-separated aliases', () => {
      const parsed = parseCliArgs(['my-app', '--packages', 'ui,email']);
      expect(parsed.provided.packages).toEqual({ uiLib: true, emailLib: true, llmLib: false });
    });

    it('accepts the lib-suffixed spellings', () => {
      const parsed = parseCliArgs(['my-app', '--packages', 'uiLib,llmLib']);
      expect(parsed.provided.packages).toEqual({ uiLib: true, emailLib: false, llmLib: true });
    });

    it('parses "none" as all-false', () => {
      const parsed = parseCliArgs(['my-app', '--packages', 'none']);
      expect(parsed.provided.packages).toEqual({ uiLib: false, emailLib: false, llmLib: false });
    });

    it('throws UsageError for unknown package names', () => {
      expect(() => parseCliArgs(['my-app', '--packages', 'ui,payments'])).toThrow(UsageError);
    });
  });

  describe('--app-name', () => {
    it('is unset unless given, so the web app is apps/web', () => {
      expect(parseCliArgs(['my-app']).provided.appName).toBeUndefined();
      expect(parseCliArgs(['my-app', '--app-name', 'star-atlas']).provided.appName).toBe('star-atlas');
    });

    it('refuses a name that is no folder name, or another project\'s', () => {
      expect(() => parseCliArgs(['my-app', '--app-name', 'Star Atlas'])).toThrow(UsageError);
      expect(() => parseCliArgs(['my-app', '--app-name', 'mobile'])).toThrow(/another project/);
    });
  });

  describe('--locales', () => {
    it('is unset unless given, so the scaffold keeps one language', () => {
      expect(parseCliArgs(['my-app']).provided.locales).toBeUndefined();
    });

    it('parses a comma-separated list in canonical form, keeping the order', () => {
      expect(parseCliArgs(['my-app', '--locales', 'en, cs']).provided.locales).toEqual(['en', 'cs']);
      // The first is the default locale, so cs first is a Czech-first app.
      expect(parseCliArgs(['my-app', '--locales', 'cs,en']).provided.locales).toEqual(['cs', 'en']);
      expect(parseCliArgs(['my-app', '--locales', 'en,PT-br,zh-hant-tw']).provided.locales).toEqual([
        'en',
        'pt-BR',
        'zh-Hant-TW',
      ]);
    });

    it('refuses a list without en, the source catalog', () => {
      expect(() => parseCliArgs(['my-app', '--locales', 'cs,de'])).toThrow(UsageError);
      expect(() => parseCliArgs(['my-app', '--locales', 'cs,de'])).toThrow(/Include en/);
    });

    it('refuses an empty list, a duplicate, a malformed tag and a tag with extensions', () => {
      expect(() => parseCliArgs(['my-app', '--locales', ' , '])).toThrow(/at least one locale/);
      expect(() => parseCliArgs(['my-app', '--locales', 'en,cs,CS'])).toThrow(/"cs" is listed twice/);
      expect(() => parseCliArgs(['my-app', '--locales', 'en,c$'])).toThrow(/not a locale tag/);
      expect(() => parseCliArgs(['my-app', '--locales', 'en,de-u-co-phonebk'])).toThrow(/optional script and region/);
      expect(() => parseCliArgs(['my-app', '--locales', 'en,c$'])).toThrow(/^Invalid --locales "en,c\$"/);
    });

    it('carries through --yes into the resolved options', () => {
      const options = resolveNonInteractiveOptions('my-app', parseCliArgs(['my-app', '--yes', '--locales', 'en,cs']));
      expect(options.locales).toEqual(['en', 'cs']);
      expect(options.preset).toBe('fullstack');
    });
  });

  describe('--preset', () => {
    it('fills provided from the preset and marks nonInteractive', () => {
      const parsed = parseCliArgs(['my-app', '--preset', 'fullstack']);
      expect(parsed.nonInteractive).toBe(true);
      expect(parsed.provided.preset).toBe('fullstack');
      expect(parsed.provided.monorepo).toBe('nx');
      expect(parsed.provided.framework).toBe('nextjs');
      expect(parsed.provided.backend).toBe('convex');
      expect(parsed.provided.deployment).toBe('dokku');
      expect(parsed.provided.mobile).toBe('ionic');
      expect(parsed.provided.payments).toBe('stripe');
      expect(parsed.provided.packages).toEqual({ uiLib: true, emailLib: true, llmLib: true });
    });

    it('lets explicit flags override preset values', () => {
      const parsed = parseCliArgs(['my-app', '--preset', 'fullstack', '--mobile', 'none', '--payments', 'none']);
      expect(parsed.provided.mobile).toBe('none');
      expect(parsed.provided.payments).toBe('none');
      expect(parsed.provided.backend).toBe('convex');
    });

    it('throws UsageError for an unknown preset', () => {
      expect(() => parseCliArgs(['my-app', '--preset', 'unicorn'])).toThrow(UsageError);
    });

    // The preset was renamed from `monkilabs` in 1.0.0 with no alias; scripts
    // still passing the old name must fail loudly and point at the new one.
    it('rejects the removed monkilabs preset and lists fullstack', () => {
      expect(() => parseCliArgs(['my-app', '--preset', 'monkilabs'])).toThrow(UsageError);
      expect(() => parseCliArgs(['my-app', '--preset', 'monkilabs'])).toThrow(/Available presets: fullstack\./);
    });

    it('does not mutate the PRESETS constant via overrides', () => {
      const parsed = parseCliArgs(['my-app', '--preset', 'fullstack', '--packages', 'none']);
      expect(parsed.provided.packages).toEqual({ uiLib: false, emailLib: false, llmLib: false });
      expect(PRESETS.fullstack.packages).toEqual({ uiLib: true, emailLib: true, llmLib: true });
    });
  });

  describe('--yes', () => {
    it('marks nonInteractive without filling provided', () => {
      const parsed = parseCliArgs(['my-app', '--yes']);
      expect(parsed.nonInteractive).toBe(true);
      expect(parsed.provided).toEqual({});
    });

    it('supports the -y short form', () => {
      expect(parseCliArgs(['my-app', '-y']).nonInteractive).toBe(true);
    });
  });
});

describe('resolveNonInteractiveOptions()', () => {
  it('--yes alone resolves to the full fullstack preset, architecture included', () => {
    const parsed = parseCliArgs(['my-app', '--yes']);
    const options = resolveNonInteractiveOptions('my-app', parsed);
    expect(options).toEqual({ ...PRESETS.fullstack, projectName: 'my-app', preset: 'fullstack' });
  });

  it('--yes with preset-shaped overrides still claims the preset', () => {
    const parsed = parseCliArgs(['my-app', '--yes', '--mobile', 'none', '--payments', 'none']);
    const options = resolveNonInteractiveOptions('my-app', parsed);
    expect(options.preset).toBe('fullstack');
    expect(options.mobile).toBe('none');
  });

  it('--yes with a divergent stack stays à-la-carte (no preset)', () => {
    const parsed = parseCliArgs(['my-app', '--yes', '--framework', 'astro', '--backend', 'supabase', '--mobile', 'none', '--packages', 'none']);
    const options = resolveNonInteractiveOptions('my-app', parsed);
    expect(options.preset).toBeUndefined();
    expect(options.framework).toBe('astro');
  });

  it('marks the preset when --preset was passed', () => {
    const parsed = parseCliArgs(['my-app', '--preset', 'fullstack']);
    const options = resolveNonInteractiveOptions('my-app', parsed);
    expect(options.preset).toBe('fullstack');
  });

  it('applies flag overrides on top of the preset', () => {
    const parsed = parseCliArgs(['my-app', '--preset', 'fullstack', '--mobile', 'none', '--packages', 'email,llm']);
    const options = resolveNonInteractiveOptions('my-app', parsed);
    expect(options.mobile).toBe('none');
    expect(options.packages).toEqual({ uiLib: false, emailLib: true, llmLib: true });
    expect(options.backend).toBe('convex');
  });
});
