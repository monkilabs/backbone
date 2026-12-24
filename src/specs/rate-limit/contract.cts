/** At most `max` attempts in one window of `windowMs` milliseconds. */
export interface RateLimit {
  /** A whole number, at least 1. */
  readonly max: number;
  /** A whole number of milliseconds, at least 1,000. */
  readonly windowMs: number;
}

/** One key's counter. */
export interface Counter {
  readonly key: string;
  /** When its window opened, in milliseconds since 1970. */
  readonly openedAt: number;
  /** How many attempts were counted in that window, at least 1. */
  readonly count: number;
}

/**
 * An app's rate limiter, as the shared tests see it. The app writes this
 * adapter around its own code; it adds no behaviour of its own.
 */
export interface RateLimiter {
  /** The longest window the app's limiter takes, in whole milliseconds: at least one hour. */
  readonly longestWindowMs: number;

  /** One attempt by `key`, which is never empty. Resolves to whether it is allowed. */
  attempt(key: string, limit: RateLimit): Promise<boolean>;

  /** Milliseconds until `key`'s next attempt would be allowed; 0 when it is allowed now. */
  wait(key: string, limit: RateLimit): Promise<number>;

  /** Runs the scheduled clean-up, with every follow-up run it asks for, until it is done. */
  cleanUp(): Promise<void>;

  /**
   * Puts counters straight into the store, without the limiter: the table and the
   * fields as the app's last release wrote them. No key has a counter yet. The
   * tests call it with up to 2,500 counters at once.
   */
  store(counters: readonly Counter[]): Promise<void>;

  /** The key of every counter in the store, in any order. A key with two counters is in it twice. */
  storedKeys(): Promise<string[]>;

  /** Sets the time the limiter reads, in milliseconds since 1970. The tests always set a later one. */
  setTime(ms: number): void;
}
