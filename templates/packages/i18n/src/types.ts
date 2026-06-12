/** Translation function: `t('key', { count: 3 })`. Mirrors next-intl's `t`. */
export type TFunction = (key: string, values?: Record<string, string | number | Date>) => string;

/**
 * Host translation capabilities injected via `I18nProvider`. Web maps these
 * to `next-intl`; mobile maps them to a lightweight catalog resolver.
 */
export interface I18nAdapter {
  useTranslations: (namespace: string) => TFunction;
  useLocale: () => string;
}
