import type { ReactNode } from 'react';
import {
  Link as RouterLink,
  useLocation,
  useNavigate,
  useParams as useRouteParams,
} from 'react-router-dom';
import {
  PlatformProvider,
  type PlatformAdapter,
  type PlatformImageProps,
  type PlatformLinkProps,
} from '{{scope}}/platform';
import { createCatalogAdapter, I18nProvider } from '{{scope}}/i18n';
import { useInitUserSettingsOnSignIn } from '{{scope}}/domain';
import { messages } from './i18n/messages.en';

// The mobile halves of the shared-code seam: same contracts as the web
// adapters (apps/web/src/app/providers.tsx), implemented with react-router
// and a static message catalog instead of next/* and next-intl.

function MobileLink({ href, children, ...rest }: PlatformLinkProps) {
  return (
    <RouterLink to={href} {...rest}>
      {children}
    </RouterLink>
  );
}

// `alt` is named, not spread, so jsx-a11y's alt-text rule can see that every
// image carries one (PlatformImageProps requires it).
function MobileImage({ priority: _priority, alt, ...props }: PlatformImageProps) {
  return <img alt={alt} {...props} />;
}

const platformAdapter: PlatformAdapter = {
  Link: MobileLink,
  Image: MobileImage,
  usePathname: () => useLocation().pathname,
  useRouter: () => {
    const navigate = useNavigate();
    return {
      push: (href) => navigate(href),
      replace: (href) => navigate(href, { replace: true }),
      back: () => navigate(-1),
    };
  },
  useSearchParams: () => {
    const { search } = useLocation();
    const params = new URLSearchParams(search);
    return { get: (key) => params.get(key) };
  },
  useParams: () => useRouteParams(),
  track: () => {},
  // Mobile has no addressable URL bar — replacing the URL is meaningless.
  replaceUrl: () => {},
};

const i18nAdapter = createCatalogAdapter(messages);

function InitUserSettingsOnSignIn() {
  useInitUserSettingsOnSignIn();
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <PlatformProvider adapter={platformAdapter}>
      <I18nProvider adapter={i18nAdapter}>
        {/* App.tsx renders this inside the Convex auth provider, so here a
            signed-in account gets its settings row, in the app's language,
            whichever screen it opens on. */}
        <InitUserSettingsOnSignIn />
        {children}
      </I18nProvider>
    </PlatformProvider>
  );
}
