import type { ComponentType, CSSProperties, MouseEventHandler, ReactNode } from 'react';

/**
 * Platform-neutral prop shapes for the host-provided navigation/image
 * primitives. Web maps these to `next/link` / `next/image`; mobile maps them
 * to react-router `Link` / a plain `<img>`.
 */
export interface PlatformLinkProps {
  href: string;
  children?: ReactNode;
  className?: string;
  onClick?: MouseEventHandler;
  target?: string;
  rel?: string;
  'aria-current'?: boolean | 'page' | 'step' | 'location' | 'date' | 'time' | 'true' | 'false';
  'aria-label'?: string;
}

export interface PlatformImageProps {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  className?: string;
  style?: CSSProperties;
  priority?: boolean;
  /** Hide a decorative image from assistive tech (paired with `alt=""`). */
  'aria-hidden'?: boolean | 'true' | 'false';
}

/** Imperative navigation, mirroring the subset of next/router screens use. */
export interface PlatformRouter {
  push: (href: string) => void;
  /** `options.scroll` mirrors next/router (skip the scroll-to-top on replace). */
  replace: (href: string, options?: { scroll?: boolean }) => void;
  back: () => void;
}

/** Read-only query-string access (`.get('lang')`). */
export interface PlatformSearchParams {
  get: (key: string) => string | null;
}

/**
 * A client analytics event: a `type` discriminator plus flat string/number/
 * boolean dimensions. Kept deliberately loose so shared code can emit events
 * without importing the host's typed event union — the host adapter maps it
 * to its real sink. Fire-and-forget.
 */
export interface PlatformAnalyticsEvent {
  type: string;
  [key: string]: string | number | boolean | undefined;
}

/**
 * The host capabilities each app injects via `PlatformProvider`. Keeping this
 * a small, explicit contract means a new capability forces every app's
 * adapter to implement it (TypeScript enforces the shape).
 */
export interface PlatformAdapter {
  Link: ComponentType<PlatformLinkProps>;
  Image: ComponentType<PlatformImageProps>;
  /** Current route path, e.g. `/dashboard`. Used for active-link styling. */
  usePathname: () => string;
  /** Imperative navigation (push/replace/back). */
  useRouter: () => PlatformRouter;
  /** Current query string. */
  useSearchParams: () => PlatformSearchParams;
  /** Dynamic route params, e.g. `{ childId: 'abc' }`. */
  useParams: () => Record<string, string | string[] | undefined>;
  /** Fire-and-forget client analytics. Defaults to a no-op without a provider. */
  track: (event: PlatformAnalyticsEvent) => void;
  /**
   * Replace the current URL in place without navigating — e.g. to strip
   * consumed query params. Web maps this to `history.replaceState`; mobile
   * (which has no addressable URL) gets a no-op default.
   */
  replaceUrl: (url: string) => void;
}
