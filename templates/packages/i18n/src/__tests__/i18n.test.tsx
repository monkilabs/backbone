/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, useTranslations, useLocale, createCatalogAdapter } from '../react';

function Greeting() {
  const t = useTranslations('auth');
  return <span>{t('signIn')}</span>;
}

function Locale() {
  return <span>{useLocale()}</span>;
}

describe('i18n', () => {
  it('echoes the key without a provider (default adapter)', () => {
    render(<Greeting />);
    expect(screen.getByText('signIn')).toBeInTheDocument();
  });

  it('default locale is en', () => {
    render(<Locale />);
    expect(screen.getByText('en')).toBeInTheDocument();
  });

  it('resolves messages through a catalog adapter', () => {
    const adapter = createCatalogAdapter({ auth: { signIn: 'Sign in' } }, 'de');
    render(
      <I18nProvider adapter={adapter}>
        <Greeting />
        <Locale />
      </I18nProvider>,
    );
    expect(screen.getByText('Sign in')).toBeInTheDocument();
    expect(screen.getByText('de')).toBeInTheDocument();
  });

  it('catalog adapter falls back to the key for unknown messages', () => {
    const adapter = createCatalogAdapter({ auth: {} });
    const t = adapter.useTranslations('auth');
    expect(t('missing')).toBe('missing');
  });
});
