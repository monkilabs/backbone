'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { I18nAdapter, TFunction } from './types';

/**
 * Default adapter — echoes the key back and reports locale `en`. Lets shared
 * components render without a provider (tests/Storybook). Apps override it
 * via `I18nProvider` (next-intl on web, a catalog resolver on mobile).
 */
const defaultAdapter: I18nAdapter = {
  useTranslations: (): TFunction => (key) => key,
  useLocale: () => 'en',
};

const I18nContext = createContext<I18nAdapter>(defaultAdapter);

export function I18nProvider({
  adapter,
  children,
}: {
  adapter: I18nAdapter;
  children: ReactNode;
}) {
  return <I18nContext.Provider value={adapter}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nAdapter {
  return useContext(I18nContext);
}

/** Namespaced translation function via the active adapter. */
export function useTranslations(namespace: string): TFunction {
  return useI18n().useTranslations(namespace);
}

/** Active locale via the adapter, e.g. `en`. */
export function useLocale(): string {
  return useI18n().useLocale();
}

/**
 * Builds a catalog-backed adapter from nested message objects keyed by
 * namespace (the shape of `messages/en.json`). Useful for hosts without an
 * i18n runtime (mobile) and for tests.
 */
export function createCatalogAdapter(
  messages: Record<string, unknown>,
  locale = 'en',
): I18nAdapter {
  const resolve = (namespace: string, key: string): string => {
    const path = `${namespace}.${key}`.split('.');
    let node: unknown = messages;
    for (const segment of path) {
      if (typeof node !== 'object' || node === null) return key;
      node = (node as Record<string, unknown>)[segment];
    }
    return typeof node === 'string' ? node : key;
  };
  // The `{name}` placeholders next-intl fills in on web, so a message that
  // names an address reads the same on mobile. Only plain names: plurals and
  // other ICU syntax need a real i18n runtime.
  const fill = (message: string, values?: Record<string, string | number | Date>): string =>
    values
      ? message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
          Object.hasOwn(values, name) ? String(values[name]) : placeholder,
        )
      : message;
  return {
    useTranslations: (namespace) => (key, values) => fill(resolve(namespace, key), values),
    useLocale: () => locale,
  };
}
