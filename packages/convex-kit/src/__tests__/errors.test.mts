import { Linter } from 'eslint';
import { ConvexError } from 'convex/values';
import { describe, expect, it } from 'vitest';
import { errorCode, errorText } from '../errors.js';
import { codedErrorSyntax } from '../eslint.js';

describe('errorCode', () => {
  it.each<[string, unknown, string | null]>([
    ['a refusal', new ConvexError({ code: 'Taken' }), 'Taken'],
    ['one of another copy of convex', Object.assign(new Error('x'), { data: { code: 'Taken', left: 3 } }), 'Taken'],
    ['a refusal without a code', new ConvexError('Taken'), null],
    ['a code that is no string', new ConvexError({ code: 7 }), null],
    ['data that is null', new ConvexError(null), null],
    ['another error', new Error('Taken'), null],
    ['nothing', undefined, null],
    ['null', null, null],
    ['a string', 'Taken', null],
  ])('of %s', (_what, error, code) => {
    expect(errorCode(error)).toBe(code);
  });
});

describe('errorText', () => {
  it.each<[string, unknown, string]>([
    ["a refusal's sentence", new ConvexError({ code: 'Taken', message: 'The name is taken.' }), 'The name is taken.'],
    ['its code, without one', new ConvexError({ code: 'Taken', message: '' }), 'Taken'],
    ['the text of a ConvexError that is only text', new ConvexError('The name is taken.'), 'The name is taken.'],
    ["another error's message", new TypeError('broken'), 'broken'],
    ['whatever else was thrown', 42, '42'],
    ['nothing', undefined, 'undefined'],
  ])('is %s', (_what, error, text) => {
    expect(errorText(error)).toBe(text);
  });
});

describe('codedErrorSyntax', () => {
  const problems = (code: string) =>
    new Linter()
      .verify(code, [{ languageOptions: { ecmaVersion: 2024, sourceType: 'module' }, rules: { 'no-restricted-syntax': ['error', ...codedErrorSyntax] } }])
      .map((problem) => problem.message);

  it.each([
    "throw new ConvexError({ code: 'Taken' });",
    "throw new ConvexError({ message: 'The name is taken.', 'code': 'Taken' });",
    "throw new ConvexError({ code, ...details });",
    "throw new values.ConvexError({ code: 'Taken' });",
    "throw new Error('broken');",
  ])('takes %s', (code) => {
    expect(problems(code)).toEqual([]);
  });

  it.each([
    "throw new ConvexError('The name is taken.');",
    'throw new ConvexError(`${name} is taken.`);',
    'throw new ConvexError(data);',
    'throw new ConvexError();',
    "throw new values.ConvexError('The name is taken.');",
    "throw new ConvexError({ message: 'The name is taken.' });",
    "throw new ConvexError({ details: { code: 'Taken' } });",
    'throw new ConvexError({ ...details });',
  ])('reports %s once', (code) => {
    expect(problems(code)).toEqual([expect.stringMatching(/code/)]);
  });
});
