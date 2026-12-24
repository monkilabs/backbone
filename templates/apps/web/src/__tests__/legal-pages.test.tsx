import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../messages/en.json';
import { LegalLinks } from '../app/[locale]/legal/LegalLinks';
import PrivacyPage, { generateMetadata as privacyMetadata } from '../app/[locale]/legal/privacy/page';
import TermsPage, { generateMetadata as termsMetadata } from '../app/[locale]/legal/terms/page';

jest.mock('../i18n/routing', () => ({ routing: { locales: ['en', 'cs'], defaultLocale: 'en' } }));
// What a request brings along: the language it is in, and a router.
jest.mock('next-intl/server', () => ({
  getTranslations: async ({ namespace }: { namespace: 'legal' }) => (key: 'privacy' | 'terms') =>
    jest.requireActual('../../messages/en.json')[namespace][key],
}));
jest.mock('../i18n/navigation', () => ({
  getPathname: ({ href, locale }: { href: string; locale: string }) => `/${locale}${href}`,
}));

let app: string;
const write = (document: string, text: string) => writeFileSync(join(app, 'content/legal/en', `${document}.md`), text);

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'legal-pages-'));
  jest.spyOn(process, 'cwd').mockReturnValue(app);
  mkdirSync(join(app, 'content/legal/en'), { recursive: true });
});

afterEach(() => {
  jest.restoreAllMocks();
  rmSync(app, { recursive: true, force: true });
});

describe.each([
  ['privacy', 'Privacy policy', PrivacyPage, privacyMetadata],
  ['terms', 'Terms of service', TermsPage, termsMetadata],
] as const)('/legal/%s', (document, title, Page, generateMetadata) => {
  const params = Promise.resolve({ locale: 'cs' });

  it('shows its text, marked as the language it is in', async () => {
    write(document, `# About ${document}\n\nRead [the law](https://example.com).`);

    render(await Page({ params }));

    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(`About ${document}`);
    expect(screen.getByRole('link', { name: 'the law' }).getAttribute('href')).toBe('https://example.com');
    expect(screen.getByRole('article').getAttribute('lang')).toBe('en');
  });

  it('stays out of search results while a marker is left', async () => {
    write(document, `# About ${document}\n\nRun by [company name].`);

    expect(await generateMetadata({ params })).toEqual({ title, robots: { index: false } });
  });

  it('may be found once every marker is filled in', async () => {
    write(document, `# About ${document}\n\nRun by Example Ltd.`);

    expect(await generateMetadata({ params })).toEqual({ title });
  });
});

it('the footer links to both, in the language of the page', () => {
  render(
    <NextIntlClientProvider locale="cs" messages={messages}>
      <LegalLinks />
    </NextIntlClientProvider>,
  );

  expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe('/cs/legal/privacy');
  expect(screen.getByRole('link', { name: 'Terms of service' }).getAttribute('href')).toBe('/cs/legal/terms');
});
