import { useCallback, useEffect } from 'react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { api } from '{{scope}}/api';
import { useLocale } from '{{scope}}/i18n';

/**
 * The current user's settings document, `null` when signed out or not yet
 * initialized, `undefined` while loading (Convex query semantics).
 */
export function useUserSettings() {
  return useQuery(api.userSettings.getSettings);
}

/**
 * Idempotent first-visit initializer — creates the settings row (and
 * triggers the welcome email) on the first authenticated call. A new account
 * takes the language the app is shown in as its email language.
 */
export function useInitUserSettings() {
  const init = useMutation(api.userSettings.init);
  const locale = useLocale();
  return useCallback(() => init({ locale }), [init, locale]);
}

/**
 * Initialises the settings whenever someone is signed in. Mount it once, inside
 * the Convex auth and i18n providers: without the row the account's emails
 * have no language and a password change refuses with "Settings not
 * initialized". Running again (another sign-in, a language change) is
 * harmless, since `init` keeps an existing row as it is.
 */
export function useInitUserSettingsOnSignIn(): void {
  const { isAuthenticated } = useConvexAuth();
  const initUserSettings = useInitUserSettings();
  useEffect(() => {
    if (!isAuthenticated) return;
    initUserSettings().catch((error: unknown) => {
      // Nothing on screen depends on it, so it is reported, not shown; the
      // next sign-in or reload tries again.
      console.error('[userSettings] init failed:', error);
    });
  }, [isAuthenticated, initUserSettings]);
}
