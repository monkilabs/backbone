/** @jest-environment node */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * The production CSP has no `'unsafe-eval'` (src/security-headers.ts). Zod
 * probes for eval with `Function('')` when it builds its first object schema,
 * and a browser logs that probe as a CSP violation, so no schema may be built
 * before src/lib/zod.ts has turned the JIT off.
 */
describe('the web app’s zod', () => {
  it('builds and checks a form schema without probing for eval', async () => {
    const probe = jest.spyOn(globalThis, 'Function');
    try {
      // A fresh copy of zod, so its cached probe result can't hide a call.
      await jest.isolateModulesAsync(async () => {
        await import('../lib/zod');
        const { z } = await import('zod');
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
  // builds a schema before src/lib/zod.ts has run would put the probe back.
  it('is set up before zod in every module of the app that imports a value from zod', () => {
    const src = resolve(__dirname, '..');
    const config = resolve(src, 'lib/zod.ts');
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
        return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
      });
    // A type-only import of zod loads nothing, so it needs no setup. No quote
    // inside the import clause, so a match never starts at an earlier import.
    const zodValue = /^import\s+(?!type\s)[^'"`]*?\bfrom\s+['"]zod(?:\/[^'"]*)?['"]/m;
    const sideEffect = /^import\s+['"]([^'"]+)['"]/gm;
    const setsUp = (file: string, specifier: string) =>
      specifier.startsWith('.') && resolve(dirname(file), specifier).replace(/(\.ts)?$/, '.ts') === config;

    const unprotected = sources(src)
      .filter((file) => file !== config)
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        const zod = zodValue.exec(source);
        if (!zod) return [];
        const setup = [...source.matchAll(sideEffect)].find((m) => setsUp(file, m[1]));
        return setup && setup.index! < zod.index ? [] : [relative(src, file)];
      });

    expect(unprotected).toEqual([]);
  });
});
