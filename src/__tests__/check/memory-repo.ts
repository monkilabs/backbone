import { vol } from 'memfs';
import { runChecks, type CheckOptions } from '../../cli/check.js';
import type { CheckResult } from '../../cli/check/report.js';

export const DIR = '/repo';

/** Files by their path in the repo; an object is written as JSON. */
export type Files = Record<string, string | object>;

export const asText = (content: string | object): string => (typeof content === 'string' ? content : JSON.stringify(content));

/** Replaces the repo in memory. The test file has to mock `node:fs/promises` with memfs. */
export function writeRepo(files: Files, dir = DIR): void {
  vol.reset();
  vol.mkdirSync(dir, { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    vol.mkdirSync(`${dir}/${file}`.replace(/\/[^/]+$/, ''), { recursive: true });
    vol.writeFileSync(`${dir}/${file}`, asText(content));
  }
}

/** The result of one check on a repo with these files and nothing else. */
export async function check(id: string, files: Files, options?: CheckOptions): Promise<CheckResult> {
  writeRepo(files);
  const { results } = await runChecks(DIR, options);
  const result = results.find((candidate) => candidate.id === id);
  if (!result) throw new Error(`no check with id ${id}`);
  return result;
}
