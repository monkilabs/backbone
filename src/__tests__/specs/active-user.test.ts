import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { activeUserCases } from '../../specs/active-user/index.cjs';
import type { SignedInFunctions } from '../../specs/active-user/index.cjs';
import { onAContextMadeByHand, onConvexTest } from './active-user-convex.js';
import { MemoryApp, permitted, wrongApps } from './active-user-guards.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('the active-user spec and its cases', () => {
  const spec = readFileSync(join(ROOT, 'src/specs/active-user/SPEC.md'), 'utf8');
  const required = [...spec.matchAll(/^- (ACTIVE-A?\d+) {2}/gm)].map((match) => match[1]!);

  it('has a case for every requirement, and a requirement for every case', () => {
    expect(required.length).toBeGreaterThan(0);
    expect(new Set(activeUserCases.map(({ id }) => id))).toEqual(new Set(required));
  });

  it('starts every title with the ID, and uses no title twice', () => {
    const titles = activeUserCases.map(({ title }) => title);
    expect(activeUserCases.filter(({ id, title }) => !title.startsWith(`${id} `))).toEqual([]);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('has no open question', () => {
    expect(spec).not.toMatch(/^\W*OPEN:/m);
  });
});

// A test that can't fail proves nothing: each of these breaks one requirement,
// and a case named after that requirement has to notice.
describe('the cases on deliberately wrong apps', () => {
  const failures = async (make: () => SignedInFunctions): Promise<{ id: string; message: string }[]> => {
    const found: { id: string; message: string }[] = [];
    for (const { id, run } of activeUserCases) {
      await run(make()).catch((error: Error) => found.push({ id, message: error.message }));
    }
    return found;
  };
  const failing = async (make: () => SignedInFunctions) => (await failures(make)).map(({ id }) => id);

  it('pass on a correct one', async () => {
    expect(await failures(() => new MemoryApp())).toEqual([]);
  });

  it.each(Object.entries(permitted))('pass on one the spec permits: %s', async (_name, App) => {
    expect(await failures(() => new App())).toEqual([]);
  });

  it.each(wrongApps.map((wrong) => [wrong.breaks, wrong.name, wrong.App] as const))('%s catches: %s', async (breaks, _name, App) => {
    expect(await failing(() => new App())).toContain(breaks);
  });

  it('say which function let whom in, and what both calls got', async () => {
    const { App } = wrongApps.find(({ name }) => name === 'does not look at the block')!;
    const [first] = await failures(() => new App());
    expect(first).toEqual({
      id: 'ACTIVE-2',
      message:
        'The token of a person who was blocked right after a call that worked must get from "profile.read" what a call without a session gets. ' +
        "With the token it answered { name: 'Name 1' }. Without a session it answered null.",
    });
  });

  it('say what a call changed that had to change nothing', async () => {
    const { App } = wrongApps.find(({ name }) => name === 'one function goes by the token alone: visits.record')!;
    const [first] = await failures(() => new App());
    expect(first?.message).toMatch(
      /^The token of a person who was blocked right after a call that worked must change nothing with "visits\.record", but in the store ".+" is now where ".+" was\.$/,
    );
  });

  it('show where two long answers differ that start the same', async () => {
    const long = 'x'.repeat(300);
    class LongErrors extends MemoryApp {
      protected override refuse(_name: unknown, token: string | null): never {
        throw Object.assign(new Error(long), { reason: token === null ? 'NotSignedIn' : 'Blocked' });
      }
    }
    const [first] = await failures(() => new LongErrors());
    expect(first?.message).toContain(`The first line that differs is "reason: 'Blocked'" with the token, and "reason: 'NotSignedIn'" without a session.`);
  });
});

// The two ways an app tests its Convex functions. The adapters differ; the cases and the functions don't.
describe.each([
  ['convex-test', onConvexTest],
  ['a context made by hand', onAContextMadeByHand],
])('the cases on Convex functions, with %s', (_name, make) => {
  it.each(activeUserCases.map((test) => [test.title, test] as const))('%s', (_title, test) => test.run(make()));
});
