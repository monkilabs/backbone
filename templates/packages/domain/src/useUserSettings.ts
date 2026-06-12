import { useMutation, useQuery } from 'convex/react';
import { api } from '{{scope}}/api';

/**
 * The current user's settings document, `null` when signed out or not yet
 * initialized, `undefined` while loading (Convex query semantics).
 */
export function useUserSettings() {
  return useQuery(api.userSettings.getSettings);
}

/**
 * Idempotent first-visit initializer — creates the settings row (and
 * triggers the welcome email) on the first authenticated call.
 */
export function useInitUserSettings() {
  return useMutation(api.userSettings.init);
}
