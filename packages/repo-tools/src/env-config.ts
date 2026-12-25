/**
 * env-manifest.config.json: what the code cannot say by itself, each entry with
 * its reason. An entry that no longer matches anything is an error
 * (env-collect.ts), so the file cannot go stale unseen.
 */
import { existsSync, readFileSync } from 'node:fs';

export type Tier = 'build' | 'runtime';

export interface EnvConfig {
  /** App → files it starts from that no other file imports, such as a service worker. */
  entries: Record<string, string[]>;
  /** Variables something outside the code reads, such as an SDK. */
  declare: Array<{ app: string; tier: Tier; names: string[]; required?: boolean; reason: string }>;
  /** Variables the code reads and no deployment sets, on purpose. */
  except: Array<{ app: string; names: string[]; reason: string }>;
  /** Reads the command cannot follow, as it printed them; the names they can have go into `declare`. */
  unresolved: Array<{ file: string; code: string; reason: string }>;
}

const DEFAULT = 'env-manifest.config.json';
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function readEnvConfig(file: string | undefined): EnvConfig {
  const config: EnvConfig = { entries: {}, declare: [], except: [], unresolved: [] };
  if (file === undefined && !existsSync(DEFAULT)) return config;
  const name = file ?? DEFAULT;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(name, 'utf8'));
  } catch (error) {
    throw new Error(`${name} could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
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
  config.declare = items('declare', declare, ['app', 'names', 'reason'], ['tier', 'required']).map((item, i) => {
    const { tier = 'runtime', required } = item;
    if (tier !== 'build' && tier !== 'runtime') return wrong(`"declare" item ${i + 1}: "tier" is "build" or "runtime"`);
    if (required !== undefined && typeof required !== 'boolean') return wrong(`"declare" item ${i + 1}: "required" is true or false`);
    return { ...item, tier } as EnvConfig['declare'][number];
  });
  config.except = items('except', except, ['app', 'names', 'reason']) as unknown as EnvConfig['except'];
  config.unresolved = items('unresolved', unresolved, ['file', 'code', 'reason']) as unknown as EnvConfig['unresolved'];
  return config;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTexts(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((text) => typeof text === 'string');
}
