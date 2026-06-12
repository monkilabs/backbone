/**
 * `{{scope}}/platform` — host-injected navigation/image primitives.
 *
 * Shared code (`@ui`, `{{scope}}/features`) imports `Link` / `Image` /
 * `usePathname` from here instead of `next/*`, so the same components run on
 * web (Next) and mobile (Ionic/react-router). Each app supplies a
 * `PlatformAdapter` via `PlatformProvider`. Must not import `next/*`,
 * `@ionic/*`, or `@capacitor/*` (enforced by module boundaries).
 */
export type {
  PlatformAdapter,
  PlatformLinkProps,
  PlatformImageProps,
  PlatformRouter,
  PlatformSearchParams,
  PlatformAnalyticsEvent,
} from './types';
export {
  PlatformProvider,
  usePlatform,
  Link,
  Image,
  usePathname,
  useRouter,
  useSearchParams,
  useParams,
  useTrack,
  useReplaceUrl,
} from './react';
