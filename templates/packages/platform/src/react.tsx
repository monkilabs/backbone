'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type {
  PlatformAdapter,
  PlatformAnalyticsEvent,
  PlatformImageProps,
  PlatformLinkProps,
  PlatformRouter,
  PlatformSearchParams,
} from './types';

const noopRouter: PlatformRouter = { push: () => {}, replace: () => {}, back: () => {} };
const emptySearchParams: PlatformSearchParams = { get: () => null };

/**
 * Default adapter — plain `<a>` / `<img>`, a static `/` path, and no-op
 * navigation. Lets shared components render without a provider (Storybook/
 * unit tests). Real apps override it via `PlatformProvider` (Next on web,
 * Ionic/react-router on mobile).
 */
const defaultAdapter: PlatformAdapter = {
  Link: ({ href, children, ...rest }: PlatformLinkProps) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  Image: ({ src, alt, width, height, className, style, 'aria-hidden': ariaHidden }: PlatformImageProps) => (
    <img src={src} alt={alt} width={width} height={height} className={className} style={style} aria-hidden={ariaHidden} />
  ),
  usePathname: () => '/',
  useRouter: () => noopRouter,
  useSearchParams: () => emptySearchParams,
  useParams: () => ({}),
  track: () => {},
  replaceUrl: () => {},
};

const PlatformContext = createContext<PlatformAdapter>(defaultAdapter);

export function PlatformProvider({
  adapter,
  children,
}: {
  adapter: PlatformAdapter;
  children: ReactNode;
}) {
  return <PlatformContext.Provider value={adapter}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformAdapter {
  return useContext(PlatformContext);
}

/** Host-aware link. Reads the active adapter from context. */
export function Link(props: PlatformLinkProps) {
  const { Link: HostLink } = usePlatform();
  return <HostLink {...props} />;
}

/** Host-aware image. Reads the active adapter from context. */
export function Image(props: PlatformImageProps) {
  const { Image: HostImage } = usePlatform();
  return <HostImage {...props} />;
}

/** Current route path via the active adapter. */
export function usePathname(): string {
  return usePlatform().usePathname();
}

/** Imperative navigation (push/replace/back) via the active adapter. */
export function useRouter(): PlatformRouter {
  return usePlatform().useRouter();
}

/** Current query string via the active adapter. */
export function useSearchParams(): PlatformSearchParams {
  return usePlatform().useSearchParams();
}

/** Dynamic route params via the active adapter. */
export function useParams(): Record<string, string | string[] | undefined> {
  return usePlatform().useParams();
}

/** Fire-and-forget client analytics via the active adapter (no-op by default). */
export function useTrack(): (event: PlatformAnalyticsEvent) => void {
  return usePlatform().track;
}

/** Replace the current URL in place (no navigation) via the active adapter. */
export function useReplaceUrl(): (url: string) => void {
  return usePlatform().replaceUrl;
}
