/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';

jest.mock('convex/react', () => ({
  useQuery: jest.fn(),
  useMutation: jest.fn(),
}));

import { useMutation, useQuery } from 'convex/react';
import { api } from '{{scope}}/api';
import { useInitUserSettings, useUserSettings } from '../useUserSettings';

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
  it('returns the api.userSettings.init mutation', () => {
    const init = jest.fn();
    jest.mocked(useMutation).mockReturnValue(init as never);

    const { result } = renderHook(() => useInitUserSettings());

    expect(useMutation).toHaveBeenCalledWith(api.userSettings.init);
    expect(result.current).toBe(init);
  });
});
