import { invariant } from '../invariant';
import { sleep } from '../sleep';

describe('invariant', () => {
  it('passes through truthy conditions', () => {
    expect(() => invariant(1, 'never')).not.toThrow();
  });

  it('throws with the message for falsy conditions', () => {
    expect(() => invariant(false, 'user must exist')).toThrow(
      'Invariant violation: user must exist',
    );
  });

  it('narrows types after the assertion', () => {
    const value: string | null = 'hello' as string | null;
    invariant(value, 'value is set');
    // After invariant, TS knows value is string — .length compiles.
    expect(value.length).toBe(5);
  });
});

describe('sleep', () => {
  it('resolves after the given delay', async () => {
    jest.useFakeTimers();
    const promise = sleep(50);
    jest.advanceTimersByTime(50);
    await expect(promise).resolves.toBeUndefined();
    jest.useRealTimers();
  });
});
