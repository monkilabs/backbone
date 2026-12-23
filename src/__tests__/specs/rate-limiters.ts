import { runInNewContext } from 'node:vm';
import type { Counter as StoredCounter, RateLimit, RateLimiter } from '../../specs/rate-limit/contract.cjs';

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Counter {
  openedAt: number;
  allowed: number;
}

/** A correct limiter. The wrong ones below each replace one of its small steps. */
export class MemoryLimiter implements RateLimiter {
  protected readonly counters = new Map<string, Counter>();
  protected now = 0;

  constructor(readonly longestWindowMs: number) {}

  setTime(ms: number): void {
    this.now = ms;
  }

  async attempt(key: string, limit: RateLimit): Promise<boolean> {
    if (this.isTooLong(limit)) return this.onTooLong(key, limit);
    const name = this.nameOf(key);
    const counter = this.counters.get(name);
    if (!counter || !this.isOpen(counter, limit)) {
      this.open(name, counter, limit);
      return true;
    }
    if (this.isFull(counter, limit)) {
      this.onRefused(counter, limit);
      return false;
    }
    counter.allowed += 1;
    this.onAllowed(counter);
    return true;
  }

  async wait(key: string, limit: RateLimit): Promise<number> {
    const counter = this.counters.get(this.nameOf(key));
    if (!counter || !this.isOpen(counter, limit) || !this.isFull(counter, limit)) return 0;
    return counter.openedAt + limit.windowMs - this.now;
  }

  async cleanUp(): Promise<void> {
    for (const [key, counter] of [...this.counters]) {
      if (this.isOld(counter)) this.counters.delete(key);
    }
  }

  async storedKeys(): Promise<string[]> {
    return [...this.counters.keys()];
  }

  async store(counters: readonly StoredCounter[]): Promise<void> {
    for (const { key, openedAt, count } of counters) this.counters.set(key, { openedAt, allowed: count });
  }

  protected isFull(counter: Counter, limit: RateLimit): boolean {
    return counter.allowed >= limit.max;
  }
  protected isTooLong(limit: RateLimit): boolean {
    return limit.windowMs > this.longestWindowMs;
  }
  protected onTooLong(_key: string, limit: RateLimit): boolean {
    throw new Error(`window of ${limit.windowMs} ms is too long`);
  }
  protected nameOf(key: string): string {
    return key;
  }
  protected isOpen(counter: Counter, limit: RateLimit): boolean {
    return this.now < counter.openedAt + limit.windowMs;
  }
  protected open(name: string, _previous: Counter | undefined, _limit: RateLimit): void {
    this.counters.set(name, { openedAt: this.now, allowed: 1 });
  }
  protected onRefused(_counter: Counter, _limit: RateLimit): void {}
  protected onAllowed(_counter: Counter): void {}
  protected isOld(counter: Counter): boolean {
    return this.now - counter.openedAt > this.longestWindowMs;
  }
}

type Make = new (longestWindowMs: number) => RateLimiter;

/** What an adapter under Jest can hand over: arrays and errors whose prototypes are not the ones the cases see. */
const inAnotherRealm = runInNewContext('({ parse: (text) => JSON.parse(text), error: (text) => new Error(text) })') as {
  parse(text: string): string[];
  error(text: string): Error;
};

/** Different from the limiter above in ways the spec leaves open: these must pass. */
export const permitted: Record<string, Make> = {
  'its lists and errors come from another JavaScript realm': class extends MemoryLimiter {
    override async storedKeys() {
      return inAnotherRealm.parse(JSON.stringify(await super.storedKeys()));
    }
    protected override onTooLong(): boolean {
      throw inAnotherRealm.error('too long');
    }
  },
  'clean-up also deletes a counter exactly as old as the longest window': class extends MemoryLimiter {
    protected override isOld(counter: Counter) {
      return this.now - counter.openedAt >= this.longestWindowMs;
    }
  },
  'fails synchronously, before it returns a promise': class extends MemoryLimiter {
    override attempt(key: string, limit: RateLimit): Promise<boolean> {
      if (this.isTooLong(limit)) throw new Error('too long');
      return super.attempt(key, limit);
    }
  },
  'asking for the wait with a window that is too long fails too': class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      if (this.isTooLong(limit)) throw new Error('too long');
      return super.wait(key, limit);
    }
  },
  'clean-up also deletes counters whose short window has ended': class extends MemoryLimiter {
    private readonly ends = new Map<Counter, number>();
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      super.open(name, previous, limit);
      this.ends.set(this.counters.get(name)!, this.now + limit.windowMs);
    }
    protected override isOld(counter: Counter) {
      return super.isOld(counter) || this.now >= this.ends.get(counter)!;
    }
  },
  'a refused attempt raises the stored count': class extends MemoryLimiter {
    protected override onRefused(counter: Counter) {
      counter.allowed += 1;
    }
  },
};

export interface WrongLimiter {
  readonly name: string;
  readonly breaks: string;
  readonly Limiter: Make;
}

/** Keeps extra rows beside the counters, the way a missing delete or a second insert would. */
class LimiterWithExtraRows extends MemoryLimiter {
  private rows: { key: string; openedAt: number }[] = [];
  protected addRow(key: string, openedAt: number) {
    this.rows.push({ key, openedAt });
  }
  override async cleanUp() {
    await super.cleanUp();
    this.rows = this.rows.filter(({ openedAt }) => this.now - openedAt <= this.longestWindowMs);
  }
  override async storedKeys() {
    return [...(await super.storedKeys()), ...this.rows.map(({ key }) => key)];
  }
}

const wrong = (breaks: string, name: string, Limiter: Make): WrongLimiter => ({ name, breaks, Limiter });

export const wrongLimiters: WrongLimiter[] = [
  wrong('RATE-1', 'allows max + 1', class extends MemoryLimiter {
    override attempt(key: string, limit: RateLimit) {
      return super.attempt(key, { ...limit, max: limit.max + 1 });
    }
  }),
  wrong('RATE-1', 'allows max - 1 when max is above 1', class extends MemoryLimiter {
    override attempt(key: string, limit: RateLimit) {
      return super.attempt(key, { ...limit, max: Math.max(1, limit.max - 1) });
    }
  }),
  wrong('RATE-1', 'refuses once, then allows again', class extends MemoryLimiter {
    protected override onRefused(counter: Counter) {
      counter.allowed = 0;
    }
  }),
  wrong('RATE-2', 'window ends 1 ms late', class extends MemoryLimiter {
    protected override isOpen(counter: Counter, limit: RateLimit) {
      return this.now <= counter.openedAt + limit.windowMs;
    }
  }),
  wrong('RATE-2', 'window ends 1 ms early', class extends MemoryLimiter {
    protected override isOpen(counter: Counter, limit: RateLimit) {
      return this.now < counter.openedAt + limit.windowMs - 1;
    }
  }),
  wrong('RATE-2', 'sliding window: an attempt counts for one window length', class extends MemoryLimiter {
    private readonly times = new Map<string, number[]>();
    override async attempt(key: string, limit: RateLimit) {
      if (this.isTooLong(limit)) throw new Error('too long');
      const recent = this.recent(key, limit);
      if (recent.length >= limit.max) return false;
      this.times.set(key, [...recent, this.now]);
      this.counters.set(key, { openedAt: recent[0] ?? this.now, allowed: recent.length + 1 });
      return true;
    }
    override async wait(key: string, limit: RateLimit) {
      const recent = this.recent(key, limit);
      return recent.length < limit.max ? 0 : recent[0]! + limit.windowMs - this.now;
    }
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters);
      for (const { key, openedAt, count } of counters) this.times.set(key, Array<number>(count).fill(openedAt));
    }
    private recent(key: string, limit: RateLimit) {
      return (this.times.get(key) ?? []).filter((time) => time > this.now - limit.windowMs);
    }
  }),
  wrong('RATE-2', 'every allowed attempt starts the window again', class extends MemoryLimiter {
    protected override onAllowed(counter: Counter) {
      counter.openedAt = this.now;
    }
  }),
  wrong('RATE-2', 'windows lined up with the clock', class extends MemoryLimiter {
    protected override open(name: string, _previous: Counter | undefined, limit: RateLimit) {
      this.counters.set(name, { openedAt: Math.floor(this.now / limit.windowMs) * limit.windowMs, allowed: 1 });
    }
  }),
  wrong('RATE-2', 'next window opens when the last one ended', class extends MemoryLimiter {
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      const passed = previous ? Math.floor((this.now - previous.openedAt) / limit.windowMs) : 0;
      this.counters.set(name, { openedAt: previous ? previous.openedAt + passed * limit.windowMs : this.now, allowed: 1 });
    }
  }),
  wrong('RATE-2', 'a window that never filled does not end', class extends MemoryLimiter {
    protected override isOpen(counter: Counter, limit: RateLimit) {
      return counter.allowed < limit.max || super.isOpen(counter, limit);
    }
  }),
  wrong('RATE-3', 'refused attempts are taken from the next window', class extends MemoryLimiter {
    private readonly refused = new Map<Counter, number>();
    protected override onRefused(counter: Counter) {
      this.refused.set(counter, (this.refused.get(counter) ?? 0) + 1);
    }
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      const debt = previous ? (this.refused.get(previous) ?? 0) : 0;
      this.counters.set(name, { openedAt: this.now, allowed: Math.min(limit.max, 1 + debt) });
    }
  }),
  wrong('RATE-3', 'a refused attempt starts the window again', class extends MemoryLimiter {
    protected override onRefused(counter: Counter) {
      counter.openedAt = this.now;
    }
  }),
  wrong('RATE-3', 'a refused attempt makes the window 1 ms longer', class extends MemoryLimiter {
    protected override onRefused(counter: Counter) {
      counter.openedAt += 1;
    }
  }),
  wrong('RATE-4', 'finds a stored key that starts with the asked one', class extends MemoryLimiter {
    protected override nameOf(key: string) {
      return [...this.counters.keys()].find((stored) => stored.startsWith(key)) ?? key;
    }
  }),
  wrong('RATE-4', 'finds a stored key that the asked one starts with', class extends MemoryLimiter {
    protected override nameOf(key: string) {
      return [...this.counters.keys()].find((stored) => key.startsWith(stored)) ?? key;
    }
  }),
  wrong('RATE-4', 'ignores upper and lower case', class extends MemoryLimiter {
    protected override nameOf(key: string) {
      return key.toLowerCase();
    }
  }),
  wrong('RATE-4', 'one window for everybody', class extends MemoryLimiter {
    private shared: number | undefined;
    protected override open(name: string, _previous: Counter | undefined, limit: RateLimit) {
      if (this.shared === undefined || this.now >= this.shared + limit.windowMs) this.shared = this.now;
      this.counters.set(name, { openedAt: this.shared, allowed: 1 });
    }
  }),
  wrong('RATE-5', 'the wait is the whole window', class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      return (await super.wait(key, limit)) > 0 ? limit.windowMs : 0;
    }
  }),
  wrong('RATE-5', 'the wait is rounded up to a second', class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      return Math.ceil((await super.wait(key, limit)) / SECOND) * SECOND;
    }
  }),
  wrong('RATE-5', 'gives the time left although an attempt is left', class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      const counter = this.counters.get(key);
      return counter && this.isOpen(counter, limit) ? counter.openedAt + limit.windowMs - this.now : 0;
    }
  }),
  wrong('RATE-5', 'the wait goes negative after the window', class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      const counter = this.counters.get(key);
      return counter && counter.allowed >= limit.max ? counter.openedAt + limit.windowMs - this.now : 0;
    }
  }),
  wrong('RATE-5', 'asking for the wait counts as an attempt', class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      const wait = await super.wait(key, limit);
      await this.attempt(key, limit);
      return wait;
    }
  }),
  wrong('RATE-5', 'asking for the wait opens an empty window', class extends MemoryLimiter {
    override async wait(key: string, limit: RateLimit) {
      if (!this.counters.has(key)) this.counters.set(key, { openedAt: this.now, allowed: 0 });
      return super.wait(key, limit);
    }
  }),
  wrong('RATE-6', 'the longest window itself fails', class extends MemoryLimiter {
    protected override isTooLong(limit: RateLimit) {
      return limit.windowMs >= this.longestWindowMs;
    }
  }),
  wrong('RATE-6', 'a one-second window fails', class extends MemoryLimiter {
    protected override isTooLong(limit: RateLimit) {
      return limit.windowMs <= SECOND || super.isTooLong(limit);
    }
  }),
  wrong('RATE-6', 'windows are whole minutes, at least one', class extends MemoryLimiter {
    private whole(limit: RateLimit) {
      return { ...limit, windowMs: Math.max(MINUTE, limit.windowMs) };
    }
    override attempt(key: string, limit: RateLimit) {
      return super.attempt(key, this.whole(limit));
    }
    override wait(key: string, limit: RateLimit) {
      return super.wait(key, this.whole(limit));
    }
  }),
  wrong('RATE-7', 'a window that is too long is accepted', class extends MemoryLimiter {
    protected override isTooLong() {
      return false;
    }
  }),
  wrong('RATE-7', 'a window that is too long is cut to the longest', class extends MemoryLimiter {
    override attempt(key: string, limit: RateLimit) {
      return super.attempt(key, { ...limit, windowMs: Math.min(limit.windowMs, this.longestWindowMs) });
    }
  }),
  wrong('RATE-7', 'a window that is too long is refused', class extends MemoryLimiter {
    protected override onTooLong() {
      return false;
    }
  }),
  wrong('RATE-7', 'a window that is too long fails and leaves a counter', class extends MemoryLimiter {
    protected override onTooLong(key: string): boolean {
      this.counters.set(key, { openedAt: this.now, allowed: 1 });
      throw new Error('too long');
    }
  }),
  wrong('RATE-7', 'a window up to a second too long is accepted', class extends MemoryLimiter {
    protected override isTooLong(limit: RateLimit) {
      return Math.floor(limit.windowMs / SECOND) > Math.floor(this.longestWindowMs / SECOND);
    }
  }),
  wrong('RATE-8', 'clean-up never runs', class extends MemoryLimiter {
    override async cleanUp() {}
  }),
  wrong('RATE-8', 'clean-up runs only once', class extends MemoryLimiter {
    private ran = false;
    override async cleanUp() {
      if (!this.ran) await super.cleanUp();
      this.ran = true;
    }
  }),
  wrong('RATE-8', 'clean-up stops after 500', class extends MemoryLimiter {
    override async cleanUp() {
      const old = [...this.counters].filter(([, counter]) => this.isOld(counter));
      for (const [key] of old.slice(0, 500)) this.counters.delete(key);
    }
  }),
  wrong('RATE-8', 'clean-up stops at 1,999', class extends MemoryLimiter {
    override async cleanUp() {
      const old = [...this.counters].filter(([, counter]) => this.isOld(counter));
      for (const [key] of old.slice(0, 1_999)) this.counters.delete(key);
    }
  }),
  wrong('RATE-8', 'clean-up stops at a page of 500 with nothing old', class extends MemoryLimiter {
    override async cleanUp() {
      const all = [...this.counters];
      for (let start = 0; start < all.length; start += 500) {
        const old = all.slice(start, start + 500).filter(([, counter]) => this.isOld(counter));
        if (old.length === 0) return;
        for (const [key] of old) this.counters.delete(key);
      }
    }
  }),
  wrong('RATE-8', 'clean-up keeps a counter 1 ms too old', class extends MemoryLimiter {
    protected override isOld(counter: Counter) {
      return this.now - counter.openedAt > this.longestWindowMs + 1;
    }
  }),
  wrong('RATE-8', 'clean-up goes by the last attempt', class extends MemoryLimiter {
    private readonly last = new Map<Counter, number>();
    protected override onAllowed(counter: Counter) {
      this.last.set(counter, this.now);
    }
    protected override onRefused(counter: Counter) {
      this.last.set(counter, this.now);
    }
    protected override isOld(counter: Counter) {
      return this.now - (this.last.get(counter) ?? counter.openedAt) > this.longestWindowMs;
    }
  }),
  wrong('RATE-9', 'clean-up deletes every counter', class extends MemoryLimiter {
    protected override isOld() {
      return true;
    }
  }),
  wrong('RATE-9', 'clean-up deletes an open counter in its last millisecond', class extends MemoryLimiter {
    protected override isOld(counter: Counter) {
      return this.now - counter.openedAt >= this.longestWindowMs - 1;
    }
  }),
  wrong('RATE-9', 'clean-up deletes open counters that are not full', class extends MemoryLimiter {
    private readonly limits = new Map<Counter, number>();
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      super.open(name, previous, limit);
      this.limits.set(this.counters.get(name)!, limit.max);
    }
    protected override isOld(counter: Counter) {
      return counter.allowed < this.limits.get(counter)! || super.isOld(counter);
    }
  }),
  wrong('RATE-9', 'clean-up goes by when the key was first stored', class extends MemoryLimiter {
    private readonly firstStored = new Map<string, number>();
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      super.open(name, previous, limit);
      if (!previous) this.firstStored.set(name, this.now);
    }
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters);
      for (const { key, openedAt } of counters) this.firstStored.set(key, openedAt);
    }
    override async cleanUp() {
      for (const key of [...this.counters.keys()]) {
        if (this.now - this.firstStored.get(key)! > this.longestWindowMs) this.counters.delete(key);
      }
    }
  }),
  wrong('RATE-10', 'a second counter after a window ends', class extends LimiterWithExtraRows {
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      if (previous) this.addRow(name, previous.openedAt);
      super.open(name, previous, limit);
    }
  }),
  wrong('RATE-10', 'a second counter after a clean-up, when the window is still open', class extends LimiterWithExtraRows {
    private forgotten = new Set<string>();
    override async cleanUp() {
      await super.cleanUp();
      this.forgotten = new Set(this.counters.keys());
    }
    override async attempt(key: string, limit: RateLimit) {
      const counter = this.counters.get(key);
      const wasOpen = counter !== undefined && this.isOpen(counter, limit);
      const verdict = await super.attempt(key, limit);
      if (verdict && wasOpen && this.forgotten.delete(key)) this.addRow(key, counter.openedAt);
      return verdict;
    }
  }),
  wrong('RATE-10', 'a second counter after a clean-up, when the next window opens', class extends LimiterWithExtraRows {
    private forgotten = new Set<string>();
    override async cleanUp() {
      await super.cleanUp();
      this.forgotten = new Set(this.counters.keys());
    }
    protected override open(name: string, previous: Counter | undefined, limit: RateLimit) {
      if (previous && this.forgotten.delete(name)) this.addRow(name, previous.openedAt);
      super.open(name, previous, limit);
    }
  }),
  wrong('RATE-10', 'a refused attempt stores a counter of its own', class extends LimiterWithExtraRows {
    override async attempt(key: string, limit: RateLimit) {
      const verdict = await super.attempt(key, limit);
      if (!verdict) this.addRow(key, this.now);
      return verdict;
    }
  }),
  wrong('RATE-11', 'ignores the stored counters: its table has a new name', class extends MemoryLimiter {
    private oldTable: string[] = [];
    override async store(counters: readonly StoredCounter[]) {
      this.oldTable = counters.map(({ key }) => key);
    }
    override async storedKeys() {
      return [...(await super.storedKeys()), ...this.oldTable];
    }
  }),
  wrong('RATE-11', 'reads the stored count but opens a new window', class extends MemoryLimiter {
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters.map((counter) => ({ ...counter, openedAt: this.now })));
    }
  }),
  wrong('RATE-11', 'reads only the stored time: the count starts from zero', class extends MemoryLimiter {
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters.map((counter) => ({ ...counter, count: 0 })));
    }
  }),
  wrong('RATE-11', 'takes every stored window for full', class extends MemoryLimiter {
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters.map((counter) => ({ ...counter, count: Infinity })));
    }
  }),
  wrong('RATE-11', 'refuses only when the count is exactly max', class extends MemoryLimiter {
    protected override isFull(counter: Counter, limit: RateLimit) {
      return counter.allowed === limit.max;
    }
  }),
  wrong('RATE-11', 'does not see that a stored window has ended', class extends MemoryLimiter {
    private readonly fromStore = new Set<Counter>();
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters);
      for (const { key } of counters) this.fromStore.add(this.counters.get(key)!);
    }
    protected override isOpen(counter: Counter, limit: RateLimit) {
      return this.fromStore.has(counter) || super.isOpen(counter, limit);
    }
  }),
  wrong('RATE-11', 'counts on from a stored counter in a second one', class extends LimiterWithExtraRows {
    private readonly fromStore = new Map<string, number>();
    override async store(counters: readonly StoredCounter[]) {
      await super.store(counters);
      for (const { key, openedAt } of counters) this.fromStore.set(key, openedAt);
    }
    override async attempt(key: string, limit: RateLimit) {
      const verdict = await super.attempt(key, limit);
      const openedAt = this.fromStore.get(key);
      if (verdict && openedAt !== undefined && this.fromStore.delete(key)) this.addRow(key, openedAt);
      return verdict;
    }
  }),
  wrong('RATE-A1', 'loses one attempt in 500', class extends MemoryLimiter {
    private made = 0;
    protected override onAllowed(counter: Counter) {
      this.made += 1;
      if (this.made % 500 === 0) counter.allowed -= 1;
    }
  }),
  wrong('RATE-A1', 'from the tenth clean-up on, gives an attempt back to counters at 4', class extends MemoryLimiter {
    private cleanUps = 0;
    override async cleanUp() {
      await super.cleanUp();
      this.cleanUps += 1;
      if (this.cleanUps < 10) return;
      for (const counter of this.counters.values()) if (counter.allowed === 4) counter.allowed = 3;
    }
  }),
];
