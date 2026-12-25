/**
 * env-manifest.config.json: what the code cannot say by itself, each entry with
 * its reason. An entry that no longer matches anything is an error
 * (env-collect.ts), so the file cannot go stale unseen.
 */
import { existsSync } from 'node:fs';
import { readJson } from './workspace.js';

export type Tier = 'build' | 'runtime';

export interface EnvConfig {
  /** App → files it starts from that no other file imports, such as a service worker. */
  entries: Record<string, string[]>;
  /** Variables something outside the code reads, such as an SDK. */
  declare: Array<{ app: string; tier: Tier; names: string[]; reason: string }>;
  /** Variables the code reads and no deployment sets, on purpose. */
  except: Array<{ app: string; names: string[]; reason: string }>;
  /** What the command cannot follow: the reads in a function, or an import. The names they can have go into `declare`. */
  unresolved: Array<{ file: string; in?: string; import?: string; reason: string }>;
}

const DEFAULT = 'env-manifest.config.json';
/** What a name must look like to be written down. Any other text may be a value that was taken for a name. */
export const NAME = /^[A-Z][A-Z0-9_]*$/;

export function readEnvConfig(file: string | undefined): EnvConfig {
  const config: EnvConfig = { entries: {}, declare: [], except: [], unresolved: [] };
  if (file === undefined && !existsSync(DEFAULT)) return config;
  const name = file ?? DEFAULT;
  const raw = readJson(name);
  const wrong = (what: string): never => {
    throw new Error(`${name}: ${what}`);
  };
  if (!isObject(raw)) return wrong('it must be an object');
  const { entries = {}, declare = [], except = [], unresolved = [], ...rest } = raw;
  const unknown = Object.keys(rest).filter((key) => key !== '//');
  if (unknown.length > 0) wrong(`unknown key "${unknown[0]}" (it takes "entries", "declare", "except" and "unresolved")`);

  if (!isObject(entries) || !Object.values(entries).every(isTexts)) wrong('"entries" must map an app to a list of files');
  config.entries = entries as EnvConfig['entries'];

  /** The items of one list, each with these texts and nothing but them and `optional`. */
  const items = (key: string, list: unknown, required: string[], optional: string[] = []) => {
    if (!Array.isArray(list)) return wrong(`"${key}" must be a list`);
    return list.map((item: unknown, i) => {
      const where = `"${key}" item ${i + 1}`;
      if (!isObject(item)) return wrong(`${where} must be an object`);
      const extra = Object.keys(item).find((k) => ![...required, ...optional].includes(k));
      if (extra !== undefined) wrong(`${where} has an unknown key "${extra}"`);
      for (const field of required) {
        const value = item[field];
        if (field === 'names' ? !isTexts(value) || value.length === 0 || !value.every((text) => NAME.test(text)) : typeof value !== 'string' || value.trim() === '') {
          wrong(`${where} needs ${field === 'names' ? '"names", a list of variable names' : `"${field}"`}`);
        }
      }
      return item;
    });
  };
  config.declare = items('declare', declare, ['app', 'names', 'reason'], ['tier']).map((item, i) => {
    const { tier = 'runtime' } = item;
    if (tier !== 'build' && tier !== 'runtime') return wrong(`"declare" item ${i + 1}: "tier" is "build" or "runtime"`);
    return { ...item, tier } as EnvConfig['declare'][number];
  });
  config.except = items('except', except, ['app', 'names', 'reason']) as unknown as EnvConfig['except'];
  config.unresolved = items('unresolved', unresolved, ['file', 'reason'], ['in', 'import']).map((item, i) => {
    if ((typeof item.in === 'string') === (typeof item.import === 'string')) return wrong(`"unresolved" item ${i + 1} needs either "in", a function, or "import", as the code writes it`);
    return item as unknown as EnvConfig['unresolved'][number];
  });
  return config;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTexts(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((text) => typeof text === 'string');
}
