import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hasLocale } from 'next-intl';
import { routing } from '../i18n/routing';
import { fillCompanyFacts } from './company';

export type LegalDocument = 'privacy' | 'terms';

export interface LegalText {
  markdown: string;
  /** The language the text is in: English where the page's own has no translation yet. */
  locale: string;
}

const SOURCE_LOCALE = 'en';

/**
 * A legal text from content/legal/<locale>/, with the company's facts filled
 * in. Next.js runs the app from its own folder, in development and in the
 * standalone build, and next.config.ts puts content/legal into that build.
 */
export async function readLegalText(document: LegalDocument, locale: string): Promise<LegalText> {
  // The locale comes from the address and becomes a folder name.
  const own = hasLocale(routing.locales, locale) ? locale : SOURCE_LOCALE;
  const read = async (from: string): Promise<LegalText> => {
    const file = join(process.cwd(), 'content', 'legal', from, `${document}.md`);
    return { markdown: fillCompanyFacts(await readFile(file, 'utf8')), locale: from };
  };
  try {
    return await read(own);
  } catch (error) {
    const untranslated = own !== SOURCE_LOCALE && (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (!untranslated) throw error;
    return read(SOURCE_LOCALE);
  }
}

/**
 * What is left to fill in: every text in square brackets, in order. A Markdown
 * link `[text](address)` is none, and `\[` writes a bracket that is part of
 * the text.
 */
export function openMarkers(markdown: string): string[] {
  return [...markdown.matchAll(/(?<!\\)\[[^[\]]+\](?!\()/g)].map(([marker]) => marker.replace(/\s+/g, ' '));
}
