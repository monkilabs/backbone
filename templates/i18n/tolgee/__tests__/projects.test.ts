import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  I18N_PROJECTS,
  isI18nProjectName,
  getProjectConfig,
  parseProjectArg,
} from '../projects';

const workspaceRoot = path.resolve(__dirname, '..', '..', '..');

describe('I18N_PROJECTS registry', () => {
  it('registers the web app', () => {
    expect(Object.keys(I18N_PROJECTS)).toEqual(['web']);
  });

  // A registry entry alone syncs nothing: without its Nx targets nobody can
  // run it, and without a place in the push workflow its source copy never
  // reaches Tolgee.
  it('wires every registered project into Nx and the CI push', () => {
    const workflow = readFileSync(path.join(workspaceRoot, '.github/workflows/i18n-push.yml'), 'utf8');
    for (const [name, cfg] of Object.entries(I18N_PROJECTS)) {
      const projectJson = path.join(workspaceRoot, path.dirname(cfg.messagesDir), 'project.json');
      const targets = (JSON.parse(readFileSync(projectJson, 'utf8')) as {
        targets: Record<string, { options?: { command?: string } }>;
      }).targets;
      expect(targets['i18n-push']?.options?.command).toContain(`--project=${name}`);
      expect(targets['i18n-pull']?.options?.command).toContain(`--project=${name}`);
      expect(workflow).toContain(`- '${cfg.messagesDir}/en.json'`);
      expect(workflow).toContain(`nx run ${name}:i18n-push`);
    }
  });

  it('every registered messagesDir actually exists in the workspace', () => {
    for (const cfg of Object.values(I18N_PROJECTS)) {
      const abs = path.join(workspaceRoot, cfg.messagesDir);
      expect(existsSync(path.join(abs, 'en.json'))).toBe(true);
      // messagesDir is workspace-relative, not absolute.
      expect(path.isAbsolute(cfg.messagesDir)).toBe(false);
    }
  });

  it('every registered project has a unique Tolgee namespace', () => {
    const names = Object.values(I18N_PROJECTS).map((c) => c.namespace);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('isI18nProjectName', () => {
  it('accepts known names and rejects others', () => {
    expect(isI18nProjectName('web')).toBe(true);
    expect(isI18nProjectName('mobile')).toBe(false);
    expect(isI18nProjectName('')).toBe(false);
  });
});

describe('getProjectConfig', () => {
  it('returns the registered config', () => {
    const cfg = getProjectConfig('web');
    expect(cfg.messagesDir).toBe('apps/web/messages');
    expect(cfg.namespace).toBe('web');
  });

  it('throws on unknown project with a helpful message listing known names', () => {
    expect(() => getProjectConfig('nope')).toThrow(/Unknown i18n project: "nope"/);
    expect(() => getProjectConfig('nope')).toThrow(Object.keys(I18N_PROJECTS).join(', '));
  });
});

describe('parseProjectArg', () => {
  let exitSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit called');
    });
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('parses --project=web, wherever it sits among the arguments', () => {
    expect(parseProjectArg(['--project=web'])).toBe('web');
    expect(parseProjectArg(['--seed', '--project=web', '--min-coverage=0.8'])).toBe('web');
  });

  it('exits with error on missing --project arg', () => {
    expect(() => parseProjectArg(['--seed'])).toThrow('process.exit called');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/Missing required --project/));
  });

  it('exits with error on invalid --project value', () => {
    expect(() => parseProjectArg(['--project=mobile'])).toThrow('process.exit called');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/Invalid --project value "mobile"/));
  });

  it('exits with error on empty --project= value', () => {
    expect(() => parseProjectArg(['--project='])).toThrow('process.exit called');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
