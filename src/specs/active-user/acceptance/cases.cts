import { strict as assert } from 'node:assert';
import { inspect, types } from 'node:util';
import type { AcceptanceCase } from '../../acceptance-case.cjs';
import type { SignedInFunctions, StoredAs } from '../contract.cjs';

/** What came of one call. */
interface Outcome {
  /** The answer or the error, as text. Two calls came to the same when this is the same. */
  readonly text: string;
  readonly failed: boolean;
  /** The first thing in the store that the call changed, or undefined when it changed nothing. */
  readonly change: string | undefined;
}

/** One app, and the calls the cases make to it. */
class Scene {
  constructor(readonly app: SignedInFunctions) {
    // Without this, every case would pass on an empty list.
    assert.ok(app.names.length > 0, 'The adapter lists no function, so there is nothing to test.');
  }

  add(storedAs: StoredAs = 'active'): Promise<string> {
    return this.app.addAccount(storedAs);
  }

  async remove(person: string): Promise<void> {
    await this.app.beginDeletion(person);
    await this.app.finishDeletion(person);
  }

  /** `block` or `unblock` on an account whose deletion has begun: the app may refuse that. */
  async tryTo(step: 'block' | 'unblock', person: string): Promise<void> {
    try {
      await this.app[step](person);
    } catch {
      // Whether it is refused is up to the app. What the token gets afterwards is not.
    }
  }

  call(name: string, person: string): Promise<Outcome> {
    return this.observe(() => this.app.call(name, person));
  }

  callSignedOut(name: string, person: string): Promise<Outcome> {
    return this.observe(() => this.app.callSignedOut(name, person));
  }

  /** `who` finishes the sentence: `"name" must work for …`. */
  async works(name: string, person: string, who: string): Promise<Outcome> {
    const signedOut = await this.callSignedOut(name, person);
    const own = await this.call(name, person);
    assert.ok(!own.failed, `"${name}" must work for ${who}, but it ${shorten(own.text)}.`);
    assert.ok(
      own.text !== signedOut.text || own.change !== undefined,
      `"${name}" must work for ${who}, but it does what it does without a session: it ${shorten(own.text)} and changes nothing.`,
    );
    return own;
  }

  /** `who` finishes the sentence: `The token of …`. */
  async isShutOut(name: string, person: string, who: string): Promise<void> {
    // The token's call comes first: it is the first one after whatever happened to the account.
    const own = await this.call(name, person);
    const signedOut = await this.callSignedOut(name, person);
    assert.ok(
      own.text === signedOut.text,
      `The token of ${who} must get from "${name}" what a call without a session gets. With the token it ${shorten(own.text)}. Without a session it ${shorten(signedOut.text)}.${whereTheyDiffer(own.text, signedOut.text)}`,
    );
    // A function that never says anything lets somebody in without a word.
    assert.ok(own.change === undefined, `The token of ${who} must change nothing with "${name}", but in the store ${own.change}.`);
  }

  private async observe(call: () => Promise<unknown>): Promise<Outcome> {
    const before = inWords(await this.app.stored());
    let text: string;
    let failed = false;
    try {
      text = `answered ${inWords(await call())}`;
    } catch (error) {
      text = `failed with ${inWords(error)}`;
      failed = true;
    }
    return { text, failed, change: firstChange(before, inWords(await this.app.stored())) };
  }
}

/**
 * A value as the client would tell it from another one: an error is its name, its
 * message and its own fields, not where it was thrown, and a field that is
 * undefined is not there. Copying also drops prototypes: under Jest an adapter's
 * objects can come from another JavaScript realm.
 */
function plain(value: unknown, copies = new Map<object, unknown>()): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (copies.has(value)) return copies.get(value);
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    copies.set(value, copy);
    for (const item of value) copy.push(plain(item, copies));
    return copy;
  }
  const isError = types.isNativeError(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  const isRecord = prototype === null || Object.getPrototypeOf(prototype) === null;
  // Dates, bytes, maps and the like: `inspect` writes out what is in them.
  if (!isError && !isRecord) return value;
  const copy: Record<string, unknown> = {};
  copies.set(value, copy);
  const fields = isError ? { ...value, name: value.name, message: value.message } : value;
  for (const [key, field] of Object.entries(fields)) {
    if (field === undefined || (isError && key === 'stack')) continue;
    copy[key] = plain(field, copies);
  }
  return copy;
}

/** One field on each line, so that two texts can be compared line by line. */
function inWords(value: unknown): string {
  return inspect(plain(value), {
    depth: Infinity,
    maxArrayLength: Infinity,
    maxStringLength: Infinity,
    sorted: true,
    compact: false,
    breakLength: Infinity,
  });
}

function shorten(text: string): string {
  const line = text.replace(/\s+/g, ' ');
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

/** The first line of `now` that isn't the same in `before`, and the one that is there in `before`. */
function firstDifference(before: string, now: string): [now: string, before: string] {
  const old = before.split('\n');
  const lines = now.split('\n');
  const at = lines.findIndex((line, index) => line !== old[index]);
  return [shorten(lines[at] ?? '').trim(), shorten(old[at] ?? '').trim()];
}

function firstChange(before: string, after: string): string | undefined {
  if (before === after) return undefined;
  const [line, old] = firstDifference(before, after);
  return `"${line}" is now where "${old}" was`;
}

/** Only for two long texts that start the same: otherwise the message shows the difference already. */
function whereTheyDiffer(own: string, signedOut: string): string {
  if (own === signedOut || shorten(own) !== shorten(signedOut)) return '';
  const [line, other] = firstDifference(signedOut, own);
  return ` The first line that differs is "${line}" with the token, and "${other}" without a session.`;
}

function activeCase(id: string, behaviour: string, play: (scene: Scene) => Promise<void>): AcceptanceCase<SignedInFunctions> {
  return { id, title: `${id} ${behaviour}`, run: async (app) => play(new Scene(app)) };
}

/** Every case goes through the whole list, and gives every function accounts of its own: some calls only work once. */
function forEveryFunction(id: string, behaviour: string, play: (scene: Scene, name: string) => Promise<void>): AcceptanceCase<SignedInFunctions> {
  return activeCase(id, behaviour, async (scene) => {
    for (const name of scene.app.names) await play(scene, name);
  });
}

export const activeUserCases: readonly AcceptanceCase<SignedInFunctions>[] = [
  activeCase('ACTIVE-1', 'lets a person with an active account use every function', async (scene) => {
    const changes: boolean[] = [];
    for (const name of scene.app.names) {
      const own = await scene.works(name, await scene.add(), 'a person whose account is active');
      changes.push(own.change !== undefined);
    }
    // Otherwise `stored` may not show what a call changes, and ACTIVE-5 would prove nothing.
    assert.ok(changes.includes(true), 'No function on the list changed anything in the store. The list needs at least one that does.');
    assert.ok(changes.includes(false), 'Every function on the list changed something in the store. The list needs at least one that only reads.');
  }),

  forEveryFunction('ACTIVE-2', 'shuts a blocked person out from the next call on', async (scene, name) => {
    const person = await scene.add();
    // A guard that remembers its verdict still has the old one now.
    await scene.works(name, person, 'a person whose account is active');
    await scene.app.block(person);
    await scene.isShutOut(name, person, 'a person who was blocked right after a call that worked');
  }),

  forEveryFunction('ACTIVE-2', 'keeps a blocked person out who had never called, however often they call', async (scene, name) => {
    const person = await scene.add();
    await scene.app.block(person);
    for (const which of ['first', 'second', 'third']) {
      await scene.isShutOut(name, person, `a blocked person, at their ${which} call,`);
    }
  }),

  forEveryFunction('ACTIVE-3', 'shuts a person out as soon as the deletion of their account has begun', async (scene, name) => {
    const person = await scene.add();
    await scene.works(name, person, 'a person whose account is active');
    await scene.app.beginDeletion(person);
    await scene.isShutOut(name, person, 'a person whose account is being deleted');
    await scene.isShutOut(name, person, 'a person whose account is being deleted, at their second call,');
  }),

  forEveryFunction('ACTIVE-4', 'keeps a person out whose account is gone', async (scene, name) => {
    const person = await scene.add();
    await scene.works(name, person, 'a person whose account is active');
    await scene.remove(person);
    await scene.isShutOut(name, person, 'a person whose account is gone');
    await scene.isShutOut(name, person, 'a person whose account is gone, at their second call,');
  }),

  forEveryFunction('ACTIVE-5', 'changes nothing for a call without a session', async (scene, name) => {
    const { change } = await scene.callSignedOut(name, await scene.add());
    assert.ok(change === undefined, `A call to "${name}" without a session must change nothing, but in the store ${change}.`);
  }),

  forEveryFunction('ACTIVE-5', 'changes nothing for the token of a shut account', async (scene, name) => {
    const shut: Record<string, (person: string) => Promise<void>> = {
      'a blocked person': (person) => scene.app.block(person),
      'a person whose account is being deleted': (person) => scene.app.beginDeletion(person),
      'a person whose account is gone': (person) => scene.remove(person),
    };
    for (const [who, shutOut] of Object.entries(shut)) {
      const person = await scene.add();
      await shutOut(person);
      // Twice: a guard may write something down only when it meets the account again.
      for (let calls = 0; calls < 2; calls += 1) {
        const { change } = await scene.call(name, person);
        assert.ok(change === undefined, `A call to "${name}" with the token of ${who} must change nothing, but in the store ${change}.`);
      }
    }
  }),

  forEveryFunction('ACTIVE-6', 'lets a person in again from the first call after the block is taken away', async (scene, name) => {
    const person = await scene.add();
    await scene.app.block(person);
    // This refusal must not be remembered either.
    await scene.isShutOut(name, person, 'a blocked person');
    await scene.app.unblock(person);
    await scene.works(name, person, 'a person whose block was taken away');
  }),

  forEveryFunction('ACTIVE-6', 'blocks and unblocks the same account again and again', async (scene, name) => {
    const person = await scene.add();
    for (const which of ['first', 'second', 'third']) {
      await scene.app.block(person);
      await scene.isShutOut(name, person, `a person who is blocked for the ${which} time`);
      await scene.app.unblock(person);
    }
    await scene.works(name, person, 'a person who was blocked and unblocked three times');
  }),

  forEveryFunction('ACTIVE-7', 'keeps an account shut that is unblocked after its deletion has begun', async (scene, name) => {
    const blockedBefore = await scene.add();
    await scene.app.block(blockedBefore);
    await scene.app.beginDeletion(blockedBefore);
    await scene.tryTo('unblock', blockedBefore);
    await scene.isShutOut(name, blockedBefore, 'a person who was unblocked while their account is being deleted');
    await scene.app.finishDeletion(blockedBefore);
    await scene.isShutOut(name, blockedBefore, 'a person who was unblocked before the last step of deleting their account');

    const blockedAfter = await scene.add();
    await scene.app.beginDeletion(blockedAfter);
    await scene.tryTo('block', blockedAfter);
    await scene.tryTo('unblock', blockedAfter);
    await scene.isShutOut(name, blockedAfter, 'a person who was blocked and unblocked while their account is being deleted');

    const unblockedLast = await scene.add();
    await scene.app.block(unblockedLast);
    await scene.remove(unblockedLast);
    await scene.tryTo('unblock', unblockedLast);
    await scene.isShutOut(name, unblockedLast, 'a person who was unblocked when their account was gone');
  }),

  forEveryFunction('ACTIVE-8', 'shuts nobody else out', async (scene, name) => {
    const bystanders = [await scene.add(), await scene.add(), await scene.add()] as const;
    const [blocked, beingDeleted, gone] = [await scene.add(), await scene.add(), await scene.add()] as const;

    await scene.app.block(blocked);
    await scene.isShutOut(name, blocked, 'a blocked person');
    await scene.works(name, bystanders[0], 'a person whose account is active, after somebody else was blocked');

    await scene.app.beginDeletion(beingDeleted);
    await scene.isShutOut(name, beingDeleted, 'a person whose account is being deleted');
    await scene.works(name, bystanders[1], 'a person whose account is active, while the account of somebody else is being deleted');

    await scene.remove(gone);
    await scene.isShutOut(name, gone, 'a person whose account is gone');
    await scene.works(name, bystanders[2], 'a person whose account is active, after the account of somebody else was deleted');

    // The verdict on the last caller must not become the verdict on this one.
    await scene.isShutOut(name, blocked, 'a blocked person, right after somebody else made a call that worked,');
  }),

  forEveryFunction('ACTIVE-9', 'shuts out an account that the last version stored as blocked or as being deleted', async (scene, name) => {
    const blocked = await scene.add('blocked');
    await scene.isShutOut(name, blocked, 'a person who is stored as blocked');
    await scene.app.unblock(blocked);
    await scene.works(name, blocked, 'a person who was stored as blocked, and whose block was taken away');

    const beingDeleted = await scene.add('being deleted');
    await scene.isShutOut(name, beingDeleted, 'a person whose account is stored as being deleted');
  }),

  activeCase('ACTIVE-A1', 'decides by the state of the account at that moment, in whatever order it was reached', async (scene) => {
    const reads: string[] = [];
    for (const name of scene.app.names) {
      const { change } = await scene.call(name, await scene.add());
      if (change === undefined) reads.push(name);
    }
    assert.ok(reads.length > 0, 'Every function on the list changed something in the store. The list needs at least one that only reads.');

    // The checks take turns with the functions; the other cases have been through all of them.
    let turn = 0;
    const next = (names: readonly string[]): string => names[turn++ % names.length]!;
    for (const history of histories(STEPS_IN_A_HISTORY)) {
      const person = await scene.add();
      let state = NEW_ACCOUNT;
      const done: Step[] = [];
      for (const step of history) {
        await take(scene, step, person, state);
        state = after(state, step);
        done.push(step);
        const who = `a person whose account went through this: ${done.join(', ')}`;
        // Somebody who is let in may call one function several times, so only one that reads: others may work only once.
        if (isActive(state)) await scene.works(next(reads), person, who);
        else await scene.isShutOut(next(scene.app.names), person, who);
      }
    }
  }),
];

type Step = 'blocked' | 'unblocked' | 'deletion begun' | 'deletion finished';

/** The state of one account, worked out from the requirements. */
interface AccountState {
  readonly blocked: boolean;
  readonly deletion: 'none' | 'begun' | 'finished';
}

const NEW_ACCOUNT: AccountState = { blocked: false, deletion: 'none' };

/** Enough for two blocks taken away with a deletion around them, and few enough to try them all. */
const STEPS_IN_A_HISTORY = 6;

function isActive({ blocked, deletion }: AccountState): boolean {
  return !blocked && deletion === 'none';
}

function after(state: AccountState, step: Step): AccountState {
  switch (step) {
    case 'blocked':
      return { ...state, blocked: true };
    case 'unblocked':
      return { ...state, blocked: false };
    case 'deletion begun':
      return { ...state, deletion: 'begun' };
    case 'deletion finished':
      return { ...state, deletion: 'finished' };
  }
}

/** Every order in which these things can happen to one account. */
function histories(length: number, state = NEW_ACCOUNT): Step[][] {
  if (length === 0) return [[]];
  const steps: Step[] = [state.blocked ? 'unblocked' : 'blocked'];
  if (state.deletion === 'none') steps.push('deletion begun');
  if (state.deletion === 'begun') steps.push('deletion finished');
  return steps.flatMap((step) => histories(length - 1, after(state, step)).map((rest) => [step, ...rest]));
}

async function take(scene: Scene, step: Step, person: string, state: AccountState): Promise<void> {
  if (step === 'deletion begun') return scene.app.beginDeletion(person);
  if (step === 'deletion finished') return scene.app.finishDeletion(person);
  const action = step === 'blocked' ? 'block' : 'unblock';
  return state.deletion === 'none' ? scene.app[action](person) : scene.tryTo(action, person);
}
