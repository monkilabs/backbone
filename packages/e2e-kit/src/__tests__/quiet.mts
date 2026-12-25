import { beforeEach, vi } from 'vitest';

/** Each refusal is also logged, which a test of refusals has no use for. */
export function quiet(): void {
  beforeEach(() => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    return () => log.mockRestore();
  });
}
