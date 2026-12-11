import { ConvexError } from 'convex/values';
import * as emailLocale from '../emailLocale';
import { fakeConvex } from './fakeConvex';

const NOW = Date.UTC(2026, 0, 15, 12);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  jest.restoreAllMocks();
});

const backend = () => fakeConvex({ functions: { emailLocale } });

describe('storeLocale', () => {
  it('stores the locale before sign-in, with no identity', async () => {
    const t = backend();

    await t.run(emailLocale.storeLocale, { email: 'a@example.com', locale: 'en' });

    expect(await t.run(emailLocale.getLocale, { email: 'a@example.com' })).toBe('en');
    expect(t.rows('emailLocales')).toEqual([expect.objectContaining({ email: 'a@example.com', locale: 'en', createdAt: NOW })]);
  });

  // Sign-in hands the code senders the address trimmed and lower-cased, so a
  // row kept as typed would never be found and the email would go out in en.
  it('stores the address in the spelling sign-in uses', async () => {
    const t = backend();

    await t.run(emailLocale.storeLocale, { email: ' Ada@Example.COM ', locale: 'en' });

    expect(t.rows('emailLocales')).toEqual([expect.objectContaining({ email: 'ada@example.com' })]);
  });

  it('reads and deletes the row under any spelling of its address', async () => {
    const t = backend();
    // A locale other than the fallback, so finding the row shows in the answer.
    t.insert('emailLocales', { email: 'ada@example.com', locale: 'de', createdAt: NOW });

    expect(await t.run(emailLocale.getLocale, { email: ' ADA@example.com' })).toBe('de');
    await t.run(emailLocale.deleteLocale, { email: 'Ada@Example.com' });
    expect(t.rows('emailLocales')).toEqual([]);
  });

  it('keeps one row for every spelling of an address', async () => {
    const t = backend();

    await t.run(emailLocale.storeLocale, { email: 'Ada@Example.com', locale: 'en' });
    await t.run(emailLocale.storeLocale, { email: 'ada@example.com', locale: 'en' });

    expect(t.rows('emailLocales')).toHaveLength(1);
  });

  it('falls back to en for a locale the app does not support', async () => {
    const t = backend();

    await t.run(emailLocale.storeLocale, { email: 'a@example.com', locale: 'xx' });

    expect(t.rows('emailLocales')).toEqual([expect.objectContaining({ locale: 'en' })]);
  });

  it('keeps one row per address', async () => {
    const t = backend();

    await t.run(emailLocale.storeLocale, { email: 'a@example.com', locale: 'en' });
    await t.run(emailLocale.storeLocale, { email: 'a@example.com', locale: 'en' });

    expect(t.rows('emailLocales')).toHaveLength(1);
  });

  it('accepts an address of 254 characters, the longest that can receive mail', async () => {
    const t = backend();
    const email = `${'a'.repeat(254 - '@example.com'.length)}@example.com`;

    await t.run(emailLocale.storeLocale, { email, locale: 'en' });

    expect(t.rows('emailLocales')).toHaveLength(1);
  });

  it('refuses a longer address, so an anonymous caller cannot store arbitrary text', async () => {
    const t = backend();
    const email = `${'a'.repeat(255 - '@example.com'.length)}@example.com`;

    await expect(t.run(emailLocale.storeLocale, { email, locale: 'en' })).rejects.toBeInstanceOf(ConvexError);
    expect(t.rows('emailLocales')).toHaveLength(0);
  });
});

describe('isSupportedLocale', () => {
  it('accepts only a locale the app has emails in', () => {
    expect(emailLocale.isSupportedLocale('en')).toBe(true);
    expect(emailLocale.isSupportedLocale('xx')).toBe(false);
    expect(emailLocale.isSupportedLocale('EN')).toBe(false);
    expect(emailLocale.isSupportedLocale('')).toBe(false);
  });
});

describe('sweepStaleLocales', () => {
  it('deletes rows older than an hour and keeps newer ones', async () => {
    const t = backend();
    t.insert('emailLocales', { email: 'old@example.com', locale: 'en', createdAt: NOW - HOUR - 1 });
    t.insert('emailLocales', { email: 'edge@example.com', locale: 'en', createdAt: NOW - HOUR });
    t.insert('emailLocales', { email: 'new@example.com', locale: 'en', createdAt: NOW - MINUTE });

    await expect(t.run(emailLocale.sweepStaleLocales, {})).resolves.toEqual({ deleted: 1 });

    expect(t.rows('emailLocales').map((row) => row.email).sort()).toEqual(['edge@example.com', 'new@example.com']);
  });

  it('deletes 500 rows a run, and runs again straight away after a full batch', async () => {
    const t = backend();
    for (let i = 0; i < 501; i++) {
      t.insert('emailLocales', { email: `old${i}@example.com`, locale: 'en', createdAt: NOW - 2 * HOUR - i });
    }

    await expect(t.run(emailLocale.sweepStaleLocales, {})).resolves.toEqual({ deleted: 500 });

    expect(t.rows('emailLocales')).toHaveLength(1);
    expect(t.scheduled).toEqual([expect.objectContaining({ name: 'emailLocale/sweepStaleLocales', delayMs: 0 })]);
  });

  it('waits for the next hourly run once a batch comes back short', async () => {
    const t = backend();
    for (let i = 0; i < 499; i++) {
      t.insert('emailLocales', { email: `old${i}@example.com`, locale: 'en', createdAt: NOW - 2 * HOUR - i });
    }

    await expect(t.run(emailLocale.sweepStaleLocales, {})).resolves.toEqual({ deleted: 499 });
    expect(t.scheduled).toEqual([]);
  });
});
