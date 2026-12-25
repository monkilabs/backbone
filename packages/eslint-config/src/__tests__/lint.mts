import { ESLint as ESLint10, type Linter } from 'eslint';
import { ESLint as ESLint9 } from 'eslint-9';
import { ignores, accessibility, javascript, reactHooks, tests, typescript } from '../index.js';

export const everything: Linter.Config[] = [ignores, typescript, javascript, reactHooks, accessibility, tests];

export const versions = [
  [`ESLint ${ESLint10.version}`, ESLint10],
  [`ESLint ${ESLint9.version}`, ESLint9 as unknown as typeof ESLint10],
] as const;

/** An ESLint that has only this config, in a directory that is not there. */
export const eslintWith = (ESLint: typeof ESLint10, config: Linter.Config[], cwd = '/app') => new ESLint({ cwd, overrideConfigFile: true, overrideConfig: config });

/** What it reports for this code in this file: `error rule`, or `warn rule`. */
export async function report(eslint: ESLint10, filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((m) => `${m.severity === 2 ? 'error' : 'warn'} ${m.ruleId ?? m.message}`);
}
