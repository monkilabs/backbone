import { join } from 'node:path';
import { PROFILES, isProfile, type Profile } from './profiles.js';
import { readIfExists } from './repo.js';

/** What a repo decided about its own check. Committed, so that the reasons are reviewed with the code. */
export const CONFIG_FILE = 'backbone.json';

/** `single-package`: one package at the root, on purpose. Left out, the repo is held to the monorepo the preset makes. */
export type Layout = 'single-package';

export interface Exception {
  check: string;
  reason: string;
}

export interface CheckConfig {
  profiles?: Profile[];
  layout?: Layout;
  exceptions: Exception[];
  /** Entries that count for nothing until somebody corrects them. */
  problems: string[];
}

/** The file can't be used at all. */
export class ConfigError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** Reads a list of profiles. Throws ConfigError on one that doesn't exist. */
export function parseProfiles(names: readonly unknown[], source: string): Profile[] {
  const unknown = names.find((name) => !isProfile(name));
  if (names.length === 0 || unknown !== undefined) {
    const got = names.length === 0 ? 'none' : JSON.stringify(unknown);
    throw new ConfigError(`${source}: the profiles are ${PROFILES.join(', ')}, got ${got}.`);
  }
  return PROFILES.filter((profile) => names.includes(profile));
}

export async function readConfig(targetDir: string): Promise<CheckConfig> {
  const raw = await readIfExists(join(targetDir, CONFIG_FILE));
  if (raw === undefined) return { exceptions: [], problems: [] };

  let config: unknown;
  try {
    config = JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(`${CONFIG_FILE} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(config)) throw new ConfigError(`${CONFIG_FILE} is not a JSON object.`);
  const { $schema: _schema, profiles, layout, exceptions = [], ...rest } = config;
  if (profiles !== undefined && !Array.isArray(profiles)) throw new ConfigError(`${CONFIG_FILE}: \`profiles\` is not a list.`);
  if (layout !== undefined && layout !== 'single-package') {
    throw new ConfigError(`${CONFIG_FILE}: \`layout\` is "single-package" or left out, got ${JSON.stringify(layout)}.`);
  }
  if (!Array.isArray(exceptions)) throw new ConfigError(`${CONFIG_FILE}: \`exceptions\` is not a list.`);

  const problems = Object.keys(rest).map((key) => `\`${key}\` means nothing here; the file holds \`profiles\`, \`layout\` and \`exceptions\`.`);
  const usable: Exception[] = [];
  exceptions.forEach((entry: unknown, index) => {
    const { check, reason } = isRecord(entry) ? entry : {};
    if (!isText(check)) problems.push(`Exception ${index + 1} names no \`check\`.`);
    else if (!isText(reason)) problems.push(`The exception for \`${check}\` has no \`reason\`, so it doesn't count.`);
    else if (usable.some((other) => other.check === check)) problems.push(`\`${check}\` has more than one exception. Keep one.`);
    else usable.push({ check, reason: reason.trim() });
  });
  return {
    ...(profiles && { profiles: parseProfiles(profiles, CONFIG_FILE) }),
    ...(layout !== undefined && { layout }),
    exceptions: usable,
    problems,
  };
}
