'use client';

import type { ReactNode } from 'react';
import NextLink from 'next/link';
import NextImage from 'next/image';
import {
  useParams as useNextParams,
  usePathname as useNextPathname,
  useRouter as useNextRouter,
  useSearchParams as useNextSearchParams,
} from 'next/navigation';
import { useLocale as useNextIntlLocale, useTranslations as useNextIntlTranslations } from 'next-intl';
import {
  PlatformProvider,
  type PlatformAdapter,
  type PlatformImageProps,
  type PlatformLinkProps,
} from '{{scope}}/platform';
import { I18nProvider, type I18nAdapter, type TFunction } from '{{scope}}/i18n';
import { useInitUserSettingsOnSignIn } from '{{scope}}/domain';

// The web halves of the shared-code seam: shared screens reach navigation/
// images through {{scope}}/platform and translations through {{scope}}/i18n;
// this file is where those contracts meet Next.js. The mobile app has its own
// adapter pair (apps/mobile/src/providers.tsx).

function WebLink({ href, children, ...rest }: PlatformLinkProps) {
  return (
    <NextLink href={href} {...rest}>
      {children}
    </NextLink>
  );
}

// `alt` is named, not spread, so jsx-a11y's alt-text rule can see that every
// image carries one (PlatformImageProps requires it).
function WebImage({ priority, alt, ...props }: PlatformImageProps) {
  if (props.width && props.height) {
    return <NextImage priority={priority} alt={alt} {...props} />;
  }
  // next/image requires dimensions; fall back to a plain img without them.
  return <img alt={alt} {...props} />;
}

const platformAdapter: PlatformAdapter = {
  Link: WebLink,
  Image: WebImage,
  usePathname: () => useNextPathname(),
  useRouter: () => {
    const router = useNextRouter();
    return {
      push: (href) => router.push(href),
      replace: (href, options) => router.replace(href, options),
      back: () => router.back(),
    };
  },
  useSearchParams: () => {
    const params = useNextSearchParams();
    return { get: (key) => params.get(key) };
  },
  useParams: () => useNextParams() as Record<string, string | string[] | undefined>,
  track: () => {},
  replaceUrl: (url) => window.history.replaceState(null, '', url),
};

const i18nAdapter: I18nAdapter = {
  useTranslations: (namespace) => {
    const t = useNextIntlTranslations(namespace);
    const translate: TFunction = (key, values) => t(key, values as never);
    return translate;
  },
  useLocale: () => useNextIntlLocale(),
};

function InitUserSettingsOnSignIn() {
  useInitUserSettingsOnSignIn();
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <PlatformProvider adapter={platformAdapter}>
      <I18nProvider adapter={i18nAdapter}>
        {/* Every page renders inside the Convex auth provider (layout.tsx), so
            here a signed-in account gets its settings row, in the page's
            language, wherever it lands. */}
        <InitUserSettingsOnSignIn />
        {children}
      </I18nProvider>
    </PlatformProvider>
  );
}
