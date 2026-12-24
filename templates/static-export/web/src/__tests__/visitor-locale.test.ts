import { routing } from '../i18n/routing';
import { visitorLocale } from '../i18n/visitor-locale';

test.each([...routing.locales])('a visitor who reads %s gets it', (locale) => {
  expect(visitorLocale([locale])).toBe(locale);
  expect(visitorLocale(['xx', locale.toUpperCase()])).toBe(locale);
});

test('another region of a language counts as that language', () => {
  const language = routing.defaultLocale.split('-')[0];
  expect(visitorLocale([`${language}-XX`]).split('-')[0]).toBe(language);
});

test('everybody else gets the default language', () => {
  expect(visitorLocale(['xx-YY'])).toBe(routing.defaultLocale);
  expect(visitorLocale([])).toBe(routing.defaultLocale);
});
