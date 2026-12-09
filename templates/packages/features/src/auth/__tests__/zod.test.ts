/** @jest-environment node */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The web app's production CSP has no `'unsafe-eval'`. Zod probes for eval
 * with `Function('')` when it builds its first object schema, and a browser
 * logs that probe as a CSP violation, so the shared screens' `z` must never
 * make it.
 */
describe('the shared screens’ zod', () => {
  it('builds and checks a form schema without probing for eval', async () => {
    const probe = jest.spyOn(globalThis, 'Function');
    try {
      // A fresh copy of zod, so its cached probe result can't hide a call.
      await jest.isolateModulesAsync(async () => {
        const { z } = await import('../zod');
        const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
        expect(schema.safeParse({ email: 'ada@example.com', password: 'x' }).success).toBe(true);
        expect(schema.safeParse({ email: 'nope', password: '' }).success).toBe(false);
      });
      // Zod's probe exactly: coverage instrumentation makes calls of its own
      // (`Function('return this')`), which a browser never sees.
      expect(probe).not.toHaveBeenCalledWith('');
    } finally {
      probe.mockRestore();
    }
  });

  // The config is global and read when a schema is built, so one module that
  // reaches zod first would put the probe back.
  it('is the only way this package reaches zod', () => {
    const src = join(__dirname, '../..');
    const files = (function walk(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : walk(path);
        return /\.tsx?$/.test(entry.name) ? [path] : [];
      });
    })(src);

    const direct = files
      .filter((file) => /from ['"]zod['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(src, file));

    expect(direct).toEqual([join('auth', 'zod.ts')]);
  });
});
