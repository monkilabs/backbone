/**
 * One acceptance test of a shared spec. It names no test runner and throws when
 * the unit breaks the requirement, so an app runs it with the runner it has:
 *
 *   for (const test of rateLimitCases) {
 *     it(test.title, () => test.run(newLimiter()));
 *   }
 */
export interface AcceptanceCase<Unit> {
  /** The requirement it proves, such as `RATE-2`. */
  readonly id: string;
  /** Starts with the requirement's ID. */
  readonly title: string;
  /** Needs a unit that nothing has used yet: make a new one for every case. */
  run(unit: Unit): Promise<void>;
}
