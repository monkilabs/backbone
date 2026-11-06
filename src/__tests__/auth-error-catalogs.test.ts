import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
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
const webErrors = (JSON.parse(read('preset/web/messages/en.json')) as { auth: { errors: Record<string, string> } }).auth.errors;
const mobileCatalog = read('preset/mobile/src/i18n/messages.en.ts');
const mobileErrors = mobileCatalog.slice(mobileCatalog.indexOf('    errors: {'), mobileCatalog.indexOf('    },', mobileCatalog.indexOf('    errors: {')));

describe('auth error catalogs', () => {
  it('reads the codes', () => {
    expect(codes).toEqual(expect.arrayContaining(['invalidCredentials', 'accountExists', 'rateLimited']));
  });

  it.each(codes)('words %s in the web and mobile catalogs', (code) => {
    expect(webErrors[code]).toEqual(expect.any(String));
    expect(mobileErrors).toMatch(new RegExp(`\\b${code}: `));
  });
});
