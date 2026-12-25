import js from '@eslint/js';
import type { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import * as parts from '../index.js';
import { eslintWith, everything, report, versions } from './lint.mjs';

const { accessibility, ignores, javascript, reactHooks, testFiles, tests, typescript } = parts;

describe.each(versions)('%s', (_version, ESLint) => {
  const all = eslintWith(ESLint, everything);
  const lint = (file: string, code: string, config?: Linter.Config[]) => report(config ? eslintWith(ESLint, config) : all, file, code);

  describe('typescript', () => {
    it.each(['a.ts', 'a.tsx', 'a.mts', 'a.cts', 'packages/ui/src/a.ts'])('reports an `any` in %s', async (file) => {
      expect(await lint(file, 'export const a: any = 1;')).toEqual(['error @typescript-eslint/no-explicit-any']);
    });

    it.each([
      ['a variable', 'const a = 1;'],
      ['an argument', 'export const f = (a: string) => 1;'],
      ['a caught error', 'try { console.log(); } catch (a) { console.log(); }'],
      ['an item of a list', 'const [a, b] = [1, 2]; console.log(b);'],
    ])('reports an unused binding: %s', async (_what, code) => {
      expect(await lint('a.ts', code)).toEqual(['error @typescript-eslint/no-unused-vars']);
      expect(await lint('a.ts', code.replace(/\ba\b/, '_a'))).toEqual([]);
    });

    it('lets a name be there to leave it out of the rest', async () => {
      expect(await lint('a.ts', 'export const f = ({ secret, ...rest }: Record<string, string>) => rest;')).toEqual([]);
    });

    it('turns its rules on as errors, none as a warning', () => {
      const on = Object.entries(typescript.rules!).filter(([, rule]) => [rule].flat()[0] !== 'off');
      expect(on.length).toBeGreaterThan(20);
      expect(on.filter(([, rule]) => [rule].flat()[0] !== 'error')).toEqual([]);
    });

    it('leaves JavaScript alone', async () => {
      expect(await lint('a.js', "var a = require('a');")).toEqual([]);
    });
  });

  describe('javascript', () => {
    it.each(['a.js', 'a.jsx', 'a.mjs', 'a.cjs'])('reads JSX in %s', async (file) => {
      expect(await lint(file, 'const a = <p>text</p>;')).toEqual([]);
      expect(await lint(file, 'const a = <p>text</p>;', [{ files: ['**/*.jsx'] }])).toEqual([expect.stringContaining('Parsing error')]);
    });

    it('reads a .cjs as CommonJS, and a .js as a module', async () => {
      expect(await lint('a.cjs', 'return;')).toEqual([]);
      expect(await lint('a.js', 'await 1; export {};')).toEqual([]);
    });
  });

  describe('reactHooks', () => {
    const onACondition = "import { useState } from 'react'; export function useA(on) { if (on) useState(0); }";
    const leftOut = "import { useEffect } from 'react'; export function useA(a) { useEffect(() => { console.log(a); }, []); }";

    it.each(['a.tsx', 'a.jsx', 'a.js', 'useA.ts', 'useA.test.ts', '__tests__/a.tsx'])('reports a hook on a condition, and warns of a dependency left out, in %s', async (file) => {
      const typed = (code: string) => (/\.tsx?$/.test(file) ? code.replace('(on)', '(on: boolean)').replace('(a)', '(a: string)') : code);
      expect(await lint(file, typed(onACondition))).toEqual(['error react-hooks/rules-of-hooks']);
      expect(await lint(file, typed(leftOut))).toEqual(['warn react-hooks/exhaustive-deps']);
    });
  });

  describe('accessibility', () => {
    it.each([
      ['an image without a text', '<img src="/a.png" />', ['jsx-a11y/alt-text']],
      ['a link that goes nowhere', '<a href="#">text</a>', ['jsx-a11y/anchor-is-valid']],
      ['a label without its field', '<label>Name</label>', ['jsx-a11y/label-has-associated-control']],
      ['a div to click on', '<div onClick={go}>text</div>', ['jsx-a11y/click-events-have-key-events', 'jsx-a11y/no-static-element-interactions']],
      ['a role that does not exist', '<div role="datepicker" />', ['jsx-a11y/aria-role']],
    ])('reports %s', async (_what, markup, rules) => {
      const code = `const go = () => 1; export const A = () => [${markup}, go];`;
      for (const file of ['a.tsx', 'a.jsx', 'packages/ui/src/a.tsx']) expect(await lint(file, code)).toEqual(rules.map((rule) => `error ${rule}`));
      for (const file of ['a.test.tsx', 'a.spec.jsx', 'src/__tests__/a.tsx']) expect(await lint(file, code)).toEqual([]);
    });

    it('checks a component as an element once the app says so, as the README shows', async () => {
      const code = 'export const A = () => <Image src="/a.png" />;';
      expect(await lint('a.tsx', code)).toEqual([]);
      expect(await lint('a.tsx', code, [...everything, { settings: { 'jsx-a11y': { components: { Image: 'img' } } } }])).toEqual(['error jsx-a11y/alt-text']);
    });

    it('allows a role the README allows', async () => {
      const code = 'export const A = () => <ul role="list"><li>text</li></ul>;';
      expect(await lint('a.tsx', code)).toEqual(['error jsx-a11y/no-redundant-roles']);
      const allowed: Linter.Config = { ...accessibility, rules: { ...accessibility.rules, 'jsx-a11y/no-redundant-roles': ['error', { nav: ['navigation'], ul: ['list'], ol: ['list'] }] } };
      expect(await lint('a.tsx', code, [typescript, allowed])).toEqual([]);
    });

    it('has every rule of the plugin that the plugin recommends', () => {
      const plugin = accessibility.plugins!['jsx-a11y']!;
      const on = Object.entries(accessibility.rules!).filter(([, rule]) => [rule].flat()[0] === 'error');
      expect(on.length).toBeGreaterThan(30);
      expect(Object.keys(accessibility.rules!).filter((rule) => !plugin.rules![rule.replace('jsx-a11y/', '')])).toEqual([]);
    });
  });

  describe('tests', () => {
    const mock = "jest.mock('./a', () => { const { b } = require('./b'); return { b }; });";

    it.each(['a.test.ts', 'a.spec.tsx', 'a.test.mts', 'convex/__tests__/helpers.ts'])('allows require() in %s, and nothing else', async (file) => {
      expect(await lint(file, mock)).toEqual([]);
      expect(await lint(file, 'export const a: any = 1; const b = 1;')).toEqual(['error @typescript-eslint/no-explicit-any', 'error @typescript-eslint/no-unused-vars']);
    });

    it.each(['a.ts', 'jest.config.ts', 'src/tests.ts', 'src/latest/a.ts'])('does not take %s for a test', async (file) => {
      expect(await lint(file, mock)).toEqual(['error @typescript-eslint/no-require-imports']);
    });

    it('needs no plugin where there is no TypeScript', async () => {
      expect(await lint('a.test.js', mock)).toEqual([]);
      expect(await lint('a.test.js', mock, [tests])).toEqual([]);
    });

    it.each(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'])('knows a test by its name in .%s', async (extension) => {
      const own = [typescript, javascript, { files: testFiles, rules: { 'no-debugger': 'error' } } satisfies Linter.Config];
      for (const file of [`a.test.${extension}`, `src/a.spec.${extension}`]) expect(await lint(file, 'debugger;', own)).toEqual(['error no-debugger']);
      expect(await lint(`a.${extension}`, 'debugger;', own)).toEqual([]);
    });

    it("gives its files to an app's own rule", async () => {
      const own = [...everything, { files: testFiles, rules: { '@typescript-eslint/no-explicit-any': 'off' } } satisfies Linter.Config];
      expect(await lint('a.test.ts', 'export const a: any = 1;', own)).toEqual([]);
      expect(await lint('a.ts', 'export const a: any = 1;', own)).toEqual(['error @typescript-eslint/no-explicit-any']);
    });
  });

  describe('ignores', () => {
    it.each([
      'dist/a.js',
      'build/a.js',
      'out/a.js',
      'coverage/lcov-report/a.js',
      'storybook-static/a.js',
      '.next/server/a.js',
      '.nx/cache/a.js',
      '.turbo/a.js',
      'next-env.d.ts',
      'convex/_generated/api.d.ts',
      'node_modules/a/index.js',
    ])('leaves out %s, at the root and in a package', async (file) => {
      expect(await all.isPathIgnored(file)).toBe(true);
      expect(await all.isPathIgnored(`packages/a/${file}`)).toBe(true);
    });

    it.each(['src/build.ts', 'src/out.ts', 'src/distance/a.ts', 'src/_generated/a.ts', 'env.d.ts'])('reads %s', async (file) => {
      expect(await all.isPathIgnored(file)).toBe(false);
    });
  });

  it('means the same files in a package whose config hands on the root config', async () => {
    const nested = eslintWith(ESLint, everything, '/app/packages/ui');
    expect(await report(nested, '/app/packages/ui/src/a.tsx', 'export const A = () => <img src="/a.png" />;')).toEqual(['error jsx-a11y/alt-text']);
    expect(await nested.isPathIgnored('/app/packages/ui/dist/a.js')).toBe(true);
    const patterns = [ignores, typescript, javascript, reactHooks, accessibility, tests].flatMap((part) => [...(part.files ?? []), ...(part.ignores ?? [])]).flat();
    expect(patterns.length).toBeGreaterThan(15);
    expect(patterns.filter((pattern) => typeof pattern !== 'string' || !pattern.startsWith('**/'))).toEqual([]);
  });

  it("goes with ESLint's own recommended rules before `typescript`, as the README says", async () => {
    const code = `
      export function size(of: string): number;
      export function size(of: string[]): number;
      export function size(of: string | string[]) { return of.length; }
      export interface Pick { (item: string): void }
      export enum Kind { One = 1 }
      export const home = (_unused: number): JSX.Element | string => window.location.href + process.cwd();
    `;
    expect(await lint('a.ts', code, [js.configs.recommended, typescript])).toEqual([]);
    expect(await lint('a.ts', code, [typescript, js.configs.recommended])).toContain('error no-redeclare');
    expect(await lint('a.js', 'export const a = { b: 1, b: 2 };', [js.configs.recommended, typescript])).toEqual(['error no-dupe-keys']);
    expect(await lint('a.ts', 'debugger;', [js.configs.recommended, typescript])).toEqual(['error no-debugger']);
  });

  it('has no rule that fails on the syntax of an app', async () => {
    const code = `
      import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
      enum Size { Small = 'small' }
      interface Props<T> { items: readonly T[]; render?: (item: T) => ReactNode; onPick(item: T): void; size?: Size }
      declare global { interface Window { tag?: string } }
      const names = { a: 1 } as const satisfies Record<string, number>;
      export default function List<T extends { id: string }>({ items, render, onPick, size = Size.Small, ...rest }: Props<T>) {
        const id = useId();
        const [open, setOpen] = useState<string | null>(null);
        const pick = useCallback((item: T) => { setOpen(item.id); onPick?.(item); }, [onPick]);
        useEffect(() => { window.tag = open ?? undefined; return () => { delete window.tag; }; }, [open]);
        return (
          <>
            <label htmlFor={id}>Filter <input id={id} type="search" autoComplete="off" aria-describedby={\`\${id}-hint\`} {...rest} /></label>
            <p id={\`\${id}-hint\`} lang="en">{names.a} of {items.length}</p>
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" aria-pressed={open === item.id} onClick={() => pick(item)} data-size={size}>{render?.(item) ?? <Icon.Small />}</button>
                </li>
              ))}
            </ul>
            <svg:rect /><video><track kind="captions" /></video><iframe title="map" src="/map" /><a href="/next">next</a><img src="/a.png" alt="" />
            <table><tbody><tr><th scope="col">a</th></tr></tbody></table>
          </>
        );
      }
      const Icon = { Small: () => <span aria-hidden="true">+</span> };
    `;
    expect(await lint('list.tsx', code)).toEqual([]);
  });
});

it('names every part, for ESLint’s messages and its config inspector', () => {
  const named = Object.entries(parts).filter((entry): entry is [string, Linter.Config] => !Array.isArray(entry[1]) && entry[0] !== 'default');
  expect(named.map(([key, part]) => [key, part.name])).toEqual(
    named.map(([key]) => [key, `@monkilabs/eslint-config/${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`]),
  );
  expect(named).toHaveLength(everything.length);
});
