import { z } from 'zod';

/**
 * `z` for this app's form schemas, with zod's JIT off.
 *
 * The production CSP (src/security-headers.ts) has no `'unsafe-eval'`, so
 * the JIT can never run in the browser. Zod would still probe for it with
 * `Function('')` when the first object schema is built, and the browser logs
 * that probe as a CSP violation on every page with a form. `jitless` skips
 * the probe. Schemas validate the same way, and dev (which sends no CSP)
 * matches production.
 *
 * The config is global, so it must be set before any schema is built: import
 * `z` from here, never from `zod` directly.
 */
z.config({ jitless: true });

export { z };
