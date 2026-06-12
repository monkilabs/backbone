/**
 * `{{scope}}/util` — platform-free shared logic.
 *
 * Anything here must run unchanged on web, mobile, and the Convex backend:
 * no `next/*`, `@ionic/*`, `@capacitor/*`, DOM, or Node-only APIs (enforced
 * by module boundaries).
 */
export { invariant } from './invariant';
export { sleep } from './sleep';
