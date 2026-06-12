/**
 * `{{scope}}/i18n` — host-injected translations.
 *
 * Shared components import `useTranslations` / `useLocale` from here instead
 * of `next-intl`, so they run on web (next-intl) and mobile (catalog
 * resolver). Each app supplies an `I18nAdapter` via `I18nProvider`. Must not
 * import `next-intl`, `next/*`, `@ionic/*`, or `@capacitor/*` (enforced by
 * module boundaries).
 */
export type { I18nAdapter, TFunction } from './types';
export { I18nProvider, useI18n, useTranslations, useLocale, createCatalogAdapter } from './react';
