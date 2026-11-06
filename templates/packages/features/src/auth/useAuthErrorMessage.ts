import { useCallback } from 'react';
import { useTranslations } from '{{scope}}/i18n';
import { AUTH_ERROR_CODES } from './authErrors';

/**
 * Puts useAuth's error codes into the app's language (`auth.errors.*` in the
 * message catalogs). Anything that isn't a code passes through unchanged:
 * the screens also show messages they have already translated.
 */
export function useAuthErrorMessage(): (error: string | null | undefined) => string {
  const t = useTranslations('auth.errors');
  return useCallback(
    (error) => {
      if (!error) return '';
      return (AUTH_ERROR_CODES as readonly string[]).includes(error) ? t(error) : error;
    },
    [t],
  );
}
