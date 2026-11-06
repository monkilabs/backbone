/** @jest-environment jsdom */
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';

jest.mock('convex/react', () => ({
  useQuery: jest.fn(),
  useMutation: jest.fn(),
  useConvexAuth: jest.fn(),
}));

import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { api } from '{{scope}}/api';
import { createCatalogAdapter, I18nProvider } from '{{scope}}/i18n';
import { useInitUserSettings, useInitUserSettingsOnSignIn, useUserSettings } from '../useUserSettings';

/** The app shown in German, as a host's i18n adapter would report it. */
const inGerman = ({ children }: { children: ReactNode }) => (
  <I18nProvider adapter={createCatalogAdapter({}, 'de')}>{children}</I18nProvider>
);

const signedIn = (isAuthenticated: boolean) =>
  jest.mocked(useConvexAuth).mockReturnValue({ isLoading: false, isAuthenticated, isRefreshing: false });

afterEach(() => {
  jest.restoreAllMocks();
});

describe('useUserSettings', () => {
  it('queries api.userSettings.getSettings and returns the result', () => {
    const settings = { _id: 's1', locale: 'en' };
    jest.mocked(useQuery).mockReturnValue(settings);

    const { result } = renderHook(() => useUserSettings());

    expect(useQuery).toHaveBeenCalledWith(api.userSettings.getSettings);
    expect(result.current).toEqual(settings);
  });
});

describe('useInitUserSettings', () => {
  it('initialises the settings in the language the app is shown in', async () => {
    const init = jest.fn(async (_args: { locale: string }) => 's1');
    jest.mocked(useMutation).mockReturnValue(init as never);

    const { result } = renderHook(() => useInitUserSettings(), { wrapper: inGerman });
    await result.current();

    // The account's emails are written in it from then on.
    expect(useMutation).toHaveBeenCalledWith(api.userSettings.init);
    expect(init).toHaveBeenCalledWith({ locale: 'de' });
  });
});

describe('useInitUserSettingsOnSignIn', () => {
  it('initialises the settings once someone is signed in', async () => {
    const init = jest.fn(async (_args: { locale: string }) => 's1');
    jest.mocked(useMutation).mockReturnValue(init as never);
    signedIn(false);

    const { rerender } = renderHook(() => useInitUserSettingsOnSignIn(), { wrapper: inGerman });
    expect(init).not.toHaveBeenCalled();
    signedIn(true);
    rerender();

    // Without the row, a password change refuses with "Settings not initialized".
    await waitFor(() => expect(init).toHaveBeenCalledWith({ locale: 'de' }));
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('reports a failed init instead of dropping it', async () => {
    const failure = new Error('Server Error');
    jest.mocked(useMutation).mockReturnValue(jest.fn(async () => Promise.reject(failure)) as never);
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    signedIn(true);

    renderHook(() => useInitUserSettingsOnSignIn(), { wrapper: inGerman });

    await waitFor(() => expect(logged).toHaveBeenCalledWith(expect.stringContaining('init'), failure));
  });
});
