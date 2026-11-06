import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The preset's useAuth returns error codes (packages/features/src/auth/authErrors.ts)
 * that the screens put into words from auth.errors in each app's catalog. A code
 * missing from a catalog shows up on screen as the bare code.
 */

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const read = (path: string) => readFileSync(join(TEMPLATES, path), 'utf8');

const codes = [...read('packages/features/src/auth/authErrors.ts').match(/AUTH_ERROR_CODES = \[([^\]]+)\]/)![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
const webCatalog = JSON.parse(read('preset/web/messages/en.json')) as { auth: Record<string, unknown> & { errors: Record<string, string> } };
const webErrors = webCatalog.auth.errors;
const mobileCatalog = read('preset/mobile/src/i18n/messages.en.ts');
const mobileErrors = mobileCatalog.slice(mobileCatalog.indexOf('    errors: {'), mobileCatalog.indexOf('    },', mobileCatalog.indexOf('    errors: {')));

// The mobile catalog is a plain object literal, so it can be read as one.
const MOBILE_START = 'export const messages = ';
const mobileMessages = new Function(
  `return ${mobileCatalog.slice(mobileCatalog.indexOf(MOBILE_START) + MOBILE_START.length, mobileCatalog.lastIndexOf('} as const;') + 1)};`,
)() as { auth: Record<string, unknown> };

/*
 * The same holds for every other key the shared auth screens look up: a key
 * one catalog lacks shows up on that platform as the bare key.
 */
const AUTH_DIR = 'packages/features/src/auth';
/** Every key looked up with `t(...)` in a screen where `t` is `useTranslations('auth')`. */
const screenKeys = [
  ...new Set(
    readdirSync(join(TEMPLATES, AUTH_DIR))
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => {
        const source = read(`${AUTH_DIR}/${file}`);
        if (!/const t = useTranslations\('auth'\)/.test(source)) return [];
        return [...source.matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1]!);
      }),
  ),
].sort();

const lookup = (catalog: Record<string, unknown>, key: string): unknown =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog);

describe('auth error catalogs', () => {
  it('reads the codes', () => {
    expect(codes).toEqual(expect.arrayContaining(['invalidCredentials', 'accountExists', 'rateLimited']));
  });

  it.each(codes)('words %s in the web and mobile catalogs', (code) => {
    expect(webErrors[code]).toEqual(expect.any(String));
    expect(mobileErrors).toMatch(new RegExp(`\\b${code}: `));
  });
});

describe('auth screen catalogs', () => {
  it('reads the keys the screens use', () => {
    expect(screenKeys).toEqual(expect.arrayContaining(['signIn', 'email', 'password', 'verificationCode']));
  });

  it.each(screenKeys)('words auth.%s in the web and mobile catalogs', (key) => {
    expect(lookup(webCatalog.auth, key), 'web catalog').toEqual(expect.any(String));
    expect(lookup(mobileMessages.auth, key), 'mobile catalog').toEqual(expect.any(String));
  });
});
