import { config } from 'zod';

/**
 * Turns zod's JIT off. Import it for its effect, before `z`, in every module
 * that builds a schema:
 *
 *   import '../lib/zod';
 *   import { z } from 'zod';
 *
 * The production CSP (src/security-headers.ts) has no `'unsafe-eval'`, so
 * the JIT can never run in the browser. Zod would still probe for it with
 * `Function('')` when the first object schema is built, and the browser logs
 * that probe as a CSP violation on every page with a form. `jitless` skips
 * the probe. Schemas validate the same way, and dev (whose CSP allows eval,
 * for React's development build) matches production.
 *
 * The config is global and read when a schema is built, so it must be set
 * before the first one; src/__tests__/zod.test.ts fails a module that imports
 * `z` without importing this first. `z` itself comes from `zod`, not from
 * here: a module that re-exports it stops the bundler from leaving out the
 * parts of zod a page never uses, about 60 KiB gzipped on a form page.
 */
config({ jitless: true });
