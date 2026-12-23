import { strict as assert } from 'node:assert';
import type { AcceptanceCase } from '../../acceptance-case.cjs';
import type { Counter, RateLimit, RateLimiter } from '../contract.cjs';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/**
 * Not on a round second, minute, hour or day: a limiter that lines its windows
 * up with the clock, or keeps whole seconds, then gives itself away.
 */
const START = Date.UTC(2026, 2, 9, 14, 23, 45, 678);

/** One limiter and the time it reads. Every time in the cases is an offset from START. */
class Scene {
  private offset = 0;
  private readonly attemptsBy = new Map<string, number>();

  constructor(readonly limiter: RateLimiter) {
    limiter.setTime(START);
  }

  get longest(): number {
    return this.limiter.longestWindowMs;
  }

  moveTo(offset: number): void {
    assert.ok(offset > this.offset, `This case is wrong: it moves time from +${this.offset} ms to +${offset} ms.`);
    this.offset = offset;
    this.limiter.setTime(START + offset);
  }

  async allows(key: string, limit: RateLimit, why: string): Promise<void> {
    await this.expectVerdict(true, key, limit, why);
  }

  async refuses(key: string, limit: RateLimit, why: string): Promise<void> {
    await this.expectVerdict(false, key, limit, why);
  }

  async expectVerdict(expected: boolean, key: string, limit: RateLimit, why: string): Promise<void> {
    const attempt = this.nameNextAttempt(key);
    const rule = `but it must be ${inWords(expected)}: ${why}. ${describe(limit)}`;
    let verdict: boolean;
    try {
      verdict = await this.limiter.attempt(key, limit);
    } catch (error) {
      // The limiter's own message would not say which attempt it was, nor that it should have worked.
      throw new Error(`${attempt} failed with an error (${String(error)}), ${rule}`, { cause: error });
    }
    assert.equal(verdict, expected, `${attempt} was ${inWords(verdict)}, ${rule}`);
  }

  async failsToAttempt(key: string, limit: RateLimit, why: string): Promise<void> {
    const attempt = this.nameNextAttempt(key);
    let verdict: boolean;
    try {
      verdict = await this.limiter.attempt(key, limit);
    } catch {
      // Which error it is, is up to the app.
      return;
    }
    assert.fail(`${attempt} was ${inWords(verdict)}, but it must fail with an error: ${why}. ${describe(limit)}`);
  }

  /** Makes all `max` attempts at this moment. The key must have no open window. */
  async useUp(key: string, limit: RateLimit): Promise<void> {
    for (let used = 0; used < limit.max; used += 1) {
      await this.allows(key, limit, `the key has used ${used} of its ${limit.max} attempts in this window`);
    }
  }

  async waits(key: string, limit: RateLimit, expectedMs: number, why: string): Promise<void> {
    const wait = await this.limiter.wait(key, limit);
    assert.equal(
      wait,
      expectedMs,
      `The wait for "${key}" at +${this.offset} ms is ${wait} ms, but it must be ${expectedMs} ms: ${why}. ${describe(limit)}`,
    );
  }

  async cleanUp(): Promise<void> {
    await this.limiter.cleanUp();
  }

  /** Here `openedAt` is an offset as well; before START it is negative. */
  async store(counters: readonly Counter[]): Promise<void> {
    await this.limiter.store(counters.map((counter) => ({ ...counter, openedAt: START + counter.openedAt })));
  }

  async doesNotStore(key: string, why: string): Promise<void> {
    const keys = await this.limiter.storedKeys();
    assert.ok(!keys.includes(key), `There is a counter for "${key}" in the store at +${this.offset} ms, but there must be none: ${why}.`);
  }

  async hasNoKeyTwice(moment: string): Promise<void> {
    const keys = await this.limiter.storedKeys();
    const twice = keys.find((key, index) => keys.indexOf(key) !== index);
    assert.equal(twice, undefined, `"${twice}" has more than one counter in the store at +${this.offset} ms, ${moment}. A key must never have two.`);
  }

  private nameNextAttempt(key: string): string {
    const number = (this.attemptsBy.get(key) ?? 0) + 1;
    this.attemptsBy.set(key, number);
    return `Attempt ${number} by "${key}" at +${this.offset} ms`;
  }
}

function describe(limit: RateLimit): string {
  return `The limit is ${limit.max} in ${limit.windowMs} ms.`;
}

function inWords(verdict: boolean): string {
  return verdict ? 'allowed' : 'refused';
}

function rateCase(id: string, behaviour: string, play: (scene: Scene) => Promise<void>): AcceptanceCase<RateLimiter> {
  return { id, title: `${id} ${behaviour}`, run: (limiter) => play(new Scene(limiter)) };
}

/** `prefix-0001`, `prefix-0002`, …: the padding keeps alphabetical order and number order the same. */
function numberedKeys(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${String(index + 1).padStart(4, '0')}`);
}

export const rateLimitCases: readonly AcceptanceCase<RateLimiter>[] = [
  rateCase('RATE-1', 'allows `max` attempts in a window and refuses every one after them', async (scene) => {
    const limits = [1, 2, 10].map((max) => ({ key: `limit-of-${max}`, limit: { max, windowMs: HOUR } }));
    for (const { key, limit } of limits) {
      await scene.useUp(key, limit);
      await scene.refuses(key, limit, 'the key has used its whole limit in this window');
    }
    for (const offset of [1, 30 * MINUTE, HOUR - 1]) {
      scene.moveTo(offset);
      for (const { key, limit } of limits) {
        await scene.refuses(key, limit, 'the key used its whole limit when the window opened, and the window is still open');
      }
    }
  }),

  rateCase('RATE-2', 'ends a window one length after its first attempt, and starts the next one empty', async (scene) => {
    const limit = { max: 3, windowMs: HOUR };
    await scene.allows('ann', limit, 'it is the first of 3 and opens the window');
    scene.moveTo(25 * MINUTE);
    await scene.allows('ann', limit, 'it is the second of 3');
    scene.moveTo(HOUR - 1);
    await scene.allows('ann', limit, 'it is the third of 3, in the last millisecond of the window');
    await scene.refuses('ann', limit, 'the window that opened at +0 ms is full and has 1 ms left');
    // Whenever the later attempts came, the window ends now, and they don't count in the next one.
    scene.moveTo(HOUR);
    await scene.useUp('ann', limit);
    await scene.refuses('ann', limit, 'all 3 attempts in the second window are used');
  }),

  rateCase('RATE-2', 'opens the next window with the next attempt, however long after the end that comes', async (scene) => {
    const limit = { max: 2, windowMs: 30 * MINUTE };
    // One attempt of two: a window that was never full ends as well.
    await scene.allows('ann', limit, 'it is the first of 2');
    scene.moveTo(45 * MINUTE);
    await scene.useUp('ann', limit);
    scene.moveTo(60 * MINUTE);
    await scene.refuses('ann', limit, 'the window opened at 45 minutes, not when the last one ended, so it is only half over');
    scene.moveTo(75 * MINUTE - 1);
    await scene.refuses('ann', limit, 'the window that opened at 45 minutes has 1 ms left');
    scene.moveTo(75 * MINUTE);
    await scene.allows('ann', limit, 'the window that opened at 45 minutes has ended');
  }),

  rateCase('RATE-3', 'lets a refused attempt change neither the end of the window nor the next window', async (scene) => {
    const limit = { max: 3, windowMs: HOUR };
    await scene.useUp('ann', limit);
    for (const offset of [1, 30 * MINUTE, HOUR - 1]) {
      scene.moveTo(offset);
      await scene.refuses('ann', limit, 'all 3 attempts in this window are used');
      await scene.refuses('ann', limit, 'all 3 attempts in this window are used');
      await scene.waits('ann', limit, HOUR - offset, 'a refused attempt must leave the end of the window where it was');
    }
    scene.moveTo(HOUR);
    await scene.useUp('ann', limit);
    await scene.refuses('ann', limit, 'all 3 attempts in the second window are used');
  }),

  rateCase('RATE-4', 'takes two keys for the same only when every character is', async (scene) => {
    const limit = { max: 1, windowMs: HOUR };
    // Longer and shorter keys, because a lookup by prefix may find either. `_` and `%` match other characters in a LIKE search.
    const keys = ['ann', 'Ann', 'anna', 'an', 'a_n', 'a%', 'ann '];
    for (const key of keys) {
      await scene.allows(key, limit, 'this exact key has made no attempt yet, only keys that look like it');
    }
    for (const key of keys) {
      await scene.refuses(key, limit, 'this exact key has used its only attempt');
    }
  }),

  rateCase('RATE-4', 'gives every key a window of its own', async (scene) => {
    const limit = { max: 1, windowMs: HOUR };
    await scene.useUp('ann', limit);
    scene.moveTo(30 * MINUTE);
    await scene.useUp('bob', limit);
    await scene.waits('bob', limit, HOUR, 'its window has just opened, 30 minutes after the one of "ann"');
    scene.moveTo(HOUR);
    await scene.allows('ann', limit, 'its own window has ended');
    await scene.refuses('bob', limit, 'its own window has 30 minutes left, although the one of "ann" has ended');
  }),

  rateCase('RATE-5', 'gives the time left in a full window, exact to the millisecond, and 0 from its end on', async (scene) => {
    // No whole number of seconds, so a rounded wait shows.
    const limit = { max: 2, windowMs: MINUTE + 1_234 };
    await scene.useUp('ann', limit);
    await scene.waits('ann', limit, limit.windowMs, 'the window has just opened and is full');
    for (const offset of [1, SECOND, 30_617, limit.windowMs - 1]) {
      scene.moveTo(offset);
      await scene.waits('ann', limit, limit.windowMs - offset, 'that is the time left in a full window');
    }
    scene.moveTo(limit.windowMs);
    await scene.waits('ann', limit, 0, 'the window ended at this very millisecond');
    scene.moveTo(HOUR);
    await scene.waits('ann', limit, 0, 'the window ended long ago, and a wait is never negative');
  }),

  rateCase('RATE-5', 'gives 0 while an attempt is left, and asking uses up and stores nothing', async (scene) => {
    const limit = { max: 2, windowMs: HOUR };
    const askThreeTimes = async (): Promise<void> => {
      for (let asked = 0; asked < 3; asked += 1) {
        await scene.waits('ann', limit, 0, 'the key has an attempt left, and asking for the wait uses none');
      }
    };
    await askThreeTimes();
    await scene.doesNotStore('ann', 'the key has only asked for the wait');

    scene.moveTo(10 * MINUTE);
    await scene.allows('ann', limit, 'it is the first of 2 and opens the window');
    await askThreeTimes();
    await scene.allows('ann', limit, 'it is the second of 2');
    scene.moveTo(70 * MINUTE - 1);
    await scene.refuses('ann', limit, 'the window opened with the first attempt, at 10 minutes, so it has 1 ms left');
  }),

  rateCase('RATE-6', 'works with windows from one second to the longest, both included', async (scene) => {
    const limits = [SECOND, SECOND + 1, 59 * MINUTE + 7, scene.longest - 1, scene.longest].map((windowMs) => ({ max: 2, windowMs }));
    let opensAt = 0;
    for (const limit of limits) {
      const key = `window-of-${limit.windowMs}-ms`;
      await scene.useUp(key, limit);
      await scene.waits(key, limit, limit.windowMs, 'the window has just opened and is full');
      scene.moveTo(opensAt + limit.windowMs - 1);
      await scene.refuses(key, limit, 'the window is full and has 1 ms left');
      opensAt += limit.windowMs;
      scene.moveTo(opensAt);
      await scene.allows(key, limit, 'the window ended at this very millisecond');
    }
  }),

  rateCase('RATE-7', 'fails with an error and stores nothing when the window is too long, even by a millisecond', async (scene) => {
    await scene.allows('bob', { max: 2, windowMs: scene.longest }, 'the longest window is not too long');
    for (const tooMuch of [1, SECOND, scene.longest]) {
      const limit = { max: 2, windowMs: scene.longest + tooMuch };
      // Once more than `max`: if the attempts were counted, the last one would be refused instead of failing.
      for (let repeat = 0; repeat < 3; repeat += 1) {
        await scene.failsToAttempt(`too-long-by-${tooMuch}-ms`, limit, `the limiter takes windows of at most ${scene.longest} ms`);
      }
    }
    // Compared as text: under Jest the list can come from another JavaScript realm, and a strict deepEqual refuses such an array.
    const stored = JSON.stringify(await scene.limiter.storedKeys());
    assert.equal(
      stored,
      '["bob"]',
      `Only "bob" has made an attempt that worked, but the store has counters for ${stored}. An attempt that fails must not leave one behind.`,
    );
  }),

  rateCase('RATE-8', 'goes by when the window opened, to the millisecond, at every clean-up', async (scene) => {
    const longestWindow = { max: 2, windowMs: scene.longest };
    const tooOld = 'its window opened 1 ms longer ago than the longest window';
    await scene.allows('used-late', longestWindow, 'it is the first of 2');
    await scene.allows('short-window', { max: 5, windowMs: SECOND }, 'it is the first of 5');
    scene.moveTo(1);
    await scene.allows('opened-later', longestWindow, 'it is the first of 2');
    scene.moveTo(scene.longest - 1);
    await scene.allows('used-late', longestWindow, 'it is the second of 2, in the last millisecond of the window');
    await scene.refuses('used-late', longestWindow, 'both attempts are used');

    scene.moveTo(scene.longest + 1);
    await scene.cleanUp();
    await scene.doesNotStore('used-late', `${tooOld}, and later attempts don't make it younger`);
    await scene.doesNotStore('short-window', tooOld);

    // "opened-later" was exactly as old as the longest window, so it could stay or go. Now it has to go.
    scene.moveTo(scene.longest + 2);
    await scene.cleanUp();
    await scene.doesNotStore('opened-later', `${tooOld}, and this is the second clean-up`);
  }),

  rateCase('RATE-8', 'deletes 2,000 old counters, even behind 500 open ones', async (scene) => {
    const openedAt = -scene.longest - 1;
    const oldCounters = numberedKeys('b-old', 2_000).map((key) => ({ key, openedAt, count: 1 }));
    const openCounters = numberedKeys('a-open', 500).map((key) => ({ key, openedAt: -1, count: 1 }));
    // The open ones come first in the store and by name: a clean-up that stops at a page
    // with nothing to delete never reaches the old ones.
    await scene.store([...openCounters, ...oldCounters]);

    await scene.cleanUp();
    const stored = new Set(await scene.limiter.storedKeys());
    const left = oldCounters.filter(({ key }) => stored.has(key));
    assert.equal(
      left.length,
      0,
      `The clean-up left ${left.length} of 2000 counters that are 1 ms older than the longest window, the first one is "${left[0]?.key}".`,
    );
    const lost = openCounters.filter(({ key }) => !stored.has(key));
    assert.equal(lost.length, 0, `The clean-up deleted ${lost.length} of 500 counters whose window opened 1 ms ago, the first one is "${lost[0]?.key}".`);

    scene.moveTo(scene.longest);
    await scene.cleanUp();
    const leftAtTheEnd = await scene.limiter.storedKeys();
    assert.equal(
      leftAtTheEnd.length,
      0,
      `The second clean-up left ${leftAtTheEnd.length} counters, but by now all 500 are 1 ms older than the longest window. The first one is "${leftAtTheEnd[0]}".`,
    );
  }),

  rateCase('RATE-9', 'keeps a counter and its used attempts until the last millisecond of the longest window', async (scene) => {
    const limit = { max: 3, windowMs: scene.longest };
    await scene.allows('ann', limit, 'it is the first of 3');
    await scene.cleanUp();
    scene.moveTo(Math.floor(scene.longest / 2));
    await scene.allows('ann', limit, 'it is the second of 3');
    await scene.cleanUp();
    scene.moveTo(scene.longest - 1);
    await scene.allows('ann', limit, 'it is the third of 3');
    await scene.cleanUp();
    await scene.refuses('ann', limit, 'all 3 attempts are used, and a clean-up must not give any of them back');
    await scene.waits('ann', limit, 1, 'a clean-up must not change when the window ends');
  }),

  rateCase('RATE-9', 'keeps the open window of a key whose first window is too old to keep', async (scene) => {
    const limit = { max: 2, windowMs: HOUR };
    await scene.useUp('ann', limit);
    scene.moveTo(scene.longest);
    await scene.useUp('ann', limit);
    scene.moveTo(scene.longest + 1);
    await scene.cleanUp();
    await scene.refuses('ann', limit, 'its present window opened 1 ms ago and is full, and the clean-up must not give it new attempts');
  }),

  rateCase('RATE-10', 'never keeps two counters for one key, through windows, refusals, waits and clean-ups', async (scene) => {
    const limit = { max: 2, windowMs: HOUR };
    const keys = ['ann', 'anna', 'bob'];
    // The last window opens when every counter of the ones before it is too old to keep.
    for (const opensAt of [0, HOUR, 2.5 * HOUR, 4 * HOUR + scene.longest]) {
      if (opensAt > 0) scene.moveTo(opensAt);
      for (const key of keys) await scene.allows(key, limit, 'it opens a new window');
      await scene.hasNoKeyTwice('after every key has opened a new window');
      await scene.cleanUp();

      scene.moveTo(opensAt + 30 * MINUTE);
      for (const key of keys) {
        await scene.allows(key, limit, 'it is the second of 2');
        await scene.refuses(key, limit, 'both attempts are used');
        await scene.waits(key, limit, 30 * MINUTE, 'the window is full and half over');
      }
      await scene.hasNoKeyTwice('after attempts and refusals that followed a clean-up');
    }
  }),

  rateCase('RATE-11', 'carries on with the counters that are already in the store', async (scene) => {
    const limit = { max: 3, windowMs: HOUR };
    await scene.store([
      { key: 'full', openedAt: -20 * MINUTE, count: 3 },
      { key: 'more-than-full', openedAt: -20 * MINUTE, count: 5 },
      { key: 'partly-used', openedAt: -20 * MINUTE, count: 1 },
      { key: 'ended', openedAt: -HOUR, count: 3 },
    ]);
    await scene.refuses('full', limit, 'the store says that all 3 attempts are used in a window that opened 20 minutes ago');
    await scene.waits('full', limit, 40 * MINUTE, 'the store says that the window opened 20 minutes ago');

    // A release that counted refused attempts as well leaves a count above `max`.
    await scene.refuses('more-than-full', limit, 'the store says that 5 attempts were counted in a window that opened 20 minutes ago');
    await scene.waits('more-than-full', limit, 40 * MINUTE, 'the store says that the window opened 20 minutes ago');

    await scene.waits('partly-used', limit, 0, 'the store says that 1 of 3 attempts is used');
    await scene.allows('partly-used', limit, 'the store says that 1 of 3 attempts is used, so this is the second');
    await scene.allows('partly-used', limit, 'the store says that 1 of 3 attempts was used, so this is the third');
    await scene.refuses('partly-used', limit, 'the attempt in the store and the 2 after it make 3');
    await scene.waits('partly-used', limit, 40 * MINUTE, 'the attempts belong to the stored window, which opened 20 minutes ago');

    await scene.allows('ended', limit, 'the window in the store ended at this very millisecond, so this opens a new one');
    await scene.waits('ended', limit, 0, 'only 1 of 3 attempts in the new window is used, and those in the store belong to the last one');

    await scene.hasNoKeyTwice('after attempts by keys that already had a counter');
    scene.moveTo(40 * MINUTE);
    await scene.allows('full', limit, 'the window in the store ended at this very millisecond');
  }),

  rateCase('RATE-A1', 'gives the verdicts and waits worked out by hand for random attempts and clean-ups', playAtRandom),
];

/** One key of the random run, with its limit. */
interface Player {
  readonly key: string;
  readonly limit: RateLimit;
}

/**
 * The requirements worked out by hand. It hears nothing of clean-ups, because RATE-9
 * says that they change no verdict.
 */
class WorkedOutByHand {
  private readonly windows = new Map<string, { readonly opensAt: number; allowed: number }>();

  attempt(player: Player, now: number): boolean {
    const window = this.openWindow(player, now);
    if (window === undefined) {
      this.windows.set(player.key, { opensAt: now, allowed: 1 });
      return true;
    }
    if (window.allowed >= player.limit.max) return false;
    window.allowed += 1;
    return true;
  }

  wait(player: Player, now: number): number {
    const window = this.openWindow(player, now);
    const isFull = window !== undefined && window.allowed >= player.limit.max;
    return isFull ? window.opensAt + player.limit.windowMs - now : 0;
  }

  /** The end of the key's open window, or `undefined` when none is open. */
  endOfWindow(player: Player, now: number): number | undefined {
    const window = this.openWindow(player, now);
    return window && window.opensAt + player.limit.windowMs;
  }

  private openWindow({ key, limit }: Player, now: number) {
    const window = this.windows.get(key);
    return window !== undefined && now < window.opensAt + limit.windowMs ? window : undefined;
  }
}

/** Seeded random numbers (mulberry32), so that a failed run can be repeated. */
class Dice {
  constructor(private state: number) {}

  /** From 0 up to, but not including, 1. */
  roll(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  }

  /** A whole number from `min` to `max`, both included. */
  between(min: number, max: number): number {
    return min + Math.floor(this.roll() * (max - min + 1));
  }

  oneOf<Item>(items: readonly Item[]): Item {
    return items[this.between(0, items.length - 1)] as Item;
  }
}

/** Short and long windows, both ends of the range, and keys that are the start of other keys. */
function choosePlayers(dice: Dice, longest: number): Player[] {
  const windows = {
    'user:1': SECOND,
    'user:12': dice.between(SECOND, MINUTE),
    'user:123': dice.between(MINUTE, HOUR),
    'ann@example.co': dice.between(SECOND, longest),
    'ann@example.com': longest - 1,
    ann: longest,
  };
  return Object.entries(windows).map(([key, windowMs]) => ({ key, limit: { max: dice.between(2, 8), windowMs } }));
}

/** Mostly small steps, so that windows fill up, and often a step right to the edge of one. */
function chooseTimeStep(dice: Dice, player: Player, end: number | undefined, now: number, longest: number): number {
  const roll = dice.roll();
  if (roll < 0.6) return 0;
  if (roll < 0.7) return 1;
  if (roll < 0.83) return dice.between(1, Math.ceil(player.limit.windowMs / 4));
  if (roll < 0.98) return end === undefined ? 0 : Math.max(0, end + dice.between(-1, 1) - now);
  // Now and then every counter gets too old at once, so the next clean-up has something to delete.
  return longest + dice.between(0, 2);
}

/** Of the first 24 seeds, the one whose run caught the most of the wrong limiters these cases were tried on. */
const SEED = 9;
const STEPS_IN_THE_RANDOM_RUN = 1_250;
const STEPS_SHOWN_ON_FAILURE = 8;

async function playAtRandom(scene: Scene): Promise<void> {
  const dice = new Dice(SEED);
  const players = choosePlayers(dice, scene.longest);
  const byHand = new WorkedOutByHand();
  const why = 'that is the answer when the requirements are worked out by hand';
  const history: string[] = [];
  let now = 0;
  let player = dice.oneOf(players);

  const playStep = async (): Promise<void> => {
    // Several steps in a row with one key: the steps in time of a long window would end the short ones before they fill.
    if (dice.roll() < 0.2) player = dice.oneOf(players);
    const { key, limit } = player;

    const timeStep = chooseTimeStep(dice, player, byHand.endOfWindow(player, now), now, scene.longest);
    if (timeStep > 0) {
      now += timeStep;
      scene.moveTo(now);
    }

    if (dice.roll() < 0.05) {
      history.push(`+${now} ms, clean-up`);
      await scene.cleanUp();
      await scene.hasNoKeyTwice('after a clean-up');
    } else {
      const verdict = byHand.attempt(player, now);
      history.push(`+${now} ms, attempt by "${key}", which must be ${inWords(verdict)}`);
      await scene.expectVerdict(verdict, key, limit, why);
    }
    await scene.waits(key, limit, byHand.wait(player, now), why);
  };

  for (let step = 1; step <= STEPS_IN_THE_RANDOM_RUN; step += 1) {
    try {
      await playStep();
    } catch (error) {
      const report = [
        error instanceof Error ? error.message : String(error),
        `This is step ${step} of the random run with seed ${SEED} and a longest window of ${scene.longest} ms, which always takes the same steps.`,
        'The last ones, the newest at the end:',
        ...history.slice(-STEPS_SHOWN_ON_FAILURE).map((line) => `  ${line}`),
      ];
      throw new Error(report.join('\n'), { cause: error });
    }
  }
}
