import { useFlag } from '@unleash/nextjs/client';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UnleashProvider, type UnleashProviderProps } from '../client.js';

// The real Unleash client, rendered as a server renders the first page.

const seen = vi.hoisted(() => ({ configs: [] as unknown[] }));
vi.mock('@unleash/nextjs', async (importOriginal) => {
  const original = await importOriginal<typeof import('@unleash/nextjs')>();
  return {
    ...original,
    FlagProvider: (props: { children: ReactNode; config?: object }) => {
      seen.configs.push(props.config);
      return createElement(original.FlagProvider, props);
    },
  };
});

const TOGGLES = [{ name: 'a-flag', enabled: true, variant: { name: 'disabled', enabled: false }, impressionData: false }];
const Flag = () => createElement('b', null, useFlag('a-flag') ? 'on' : 'off');
const render = (props: Omit<UnleashProviderProps, 'children'> = {}) =>
  renderToStaticMarkup(createElement(UnleashProvider, props as UnleashProviderProps, createElement(Flag)));

beforeEach(() => {
  seen.configs = [];
  vi.stubEnv('NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL', 'https://flags.example.com/api/frontend');
  vi.stubEnv('NEXT_PUBLIC_UNLEASH_FRONTEND_API_TOKEN', 'a-token');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("shows the server's values in the first render", () => {
  expect(render({ bootstrapToggles: TOGGLES })).toBe('<b>on</b>');
  // What the browser has stored from an earlier visit is newer than the page.
  expect(seen.configs).toEqual([{ bootstrap: TOGGLES, bootstrapOverride: false }]);
});

it.each([undefined, []])('leaves the client to itself when the server has no values (%j)', (bootstrapToggles) => {
  expect(render({ bootstrapToggles })).toBe('<b>off</b>');
  expect(seen.configs).toEqual([undefined]);
});

it('starts no client in a build without a flag server, where every flag is off', () => {
  vi.stubEnv('NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL', '');
  // The hooks say on every render that they have no provider.
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(render({ bootstrapToggles: TOGGLES })).toBe('<b>off</b>');
  expect(seen.configs).toEqual([]);
  expect(error).toHaveBeenCalled();
});
