/**
 * Single source of truth for dependency versions that appear in more than one
 * place (generator code and/or the workspace templates). The Phase-0 smoke
 * gate caught a real instance of the failure mode this prevents: the stripe
 * generator pinned `^17` while the workspace template carried `^22`, and the
 * generator silently won — breaking every preset build.
 *
 * Bump versions here; `src/__tests__/versions.test.ts` keeps
 * `templates/nx/package.json` in agreement for the entries it also declares.
 */
export const TEMPLATE_VERSIONS = {
  stripe: '^22.0.0',
  convex: '^1.0.0',
  convexDevAuth: '^0.0.80',
  authCore: '^0.37.0',
  astro: '^5.0.0',
  astrojsNode: '^9.0.0',
  astrojsCheck: '^0.9.0',
  vitest: '^4.0.0',
  typescript: '^5.0.0',
  turbo: '^2.0.0',
} as const;
