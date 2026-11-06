/**
 * `{{scope}}/domain` — Convex data-access hooks.
 *
 * Screens and apps consume the backend through these hooks instead of
 * calling `useQuery(api…)` inline, so the data layer stays in one place and
 * the components stay presentational. Source-only (no build target): the
 * hooks import `{{scope}}/api`, which pulls in the full Convex type graph —
 * the app builds compile it.
 */
export { useUserSettings, useInitUserSettings, useInitUserSettingsOnSignIn } from './useUserSettings';
