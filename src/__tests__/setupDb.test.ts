import { describe, it, expect, vi } from 'vitest';
import { setupDatabase, type Runner } from '../cli/setupDb.js';

describe('setupDatabase()', () => {
  it('installs, then runs db:setup in the project, passing --admin on', () => {
    const runner = vi.fn<Runner>(() => ({ status: 0, error: undefined }));
    setupDatabase('/work/shop', 'ada@example.com', runner);
    expect(runner.mock.calls).toEqual([
      ['npm', ['install'], '/work/shop'],
      ['npm', ['run', 'db:setup', '--', '--admin', 'ada@example.com'], '/work/shop'],
    ]);
  });

  it('runs db:setup without arguments when no admin is asked for', () => {
    const runner = vi.fn<Runner>(() => ({ status: 0, error: undefined }));
    setupDatabase('/work/shop', undefined, runner);
    expect(runner.mock.calls[1]).toEqual(['npm', ['run', 'db:setup'], '/work/shop']);
  });

  it('stops at a failed step, saying the project itself is there', () => {
    const runner = vi.fn<Runner>(() => ({ status: 1, error: undefined }));
    expect(() => setupDatabase('/work/shop', undefined, runner)).toThrow(/`npm install` failed in \/work\/shop \(exit 1\)\. The project is scaffolded/);
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it('reports a command that could not start', () => {
    const missing = Object.assign(new Error('spawn npm ENOENT'), { code: 'ENOENT' });
    const runner = vi.fn<Runner>(() => ({ status: null, error: missing }));
    expect(() => setupDatabase('/work/shop', undefined, runner)).toThrow('spawn npm ENOENT');
  });
});
