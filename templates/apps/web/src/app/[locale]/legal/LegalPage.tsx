import type { Metadata } from 'next';
import { marked } from 'marked';
import { getTranslations } from 'next-intl/server';
import { openMarkers, readLegalText, type LegalDocument, type LegalText } from '../../../lib/legal';

export interface LegalPageProps {
  params: Promise<{ locale: string }>;
}

/** `generateMetadata` of a legal page: it stays out of search results until every marker in its text is filled in. */
export function legalMetadata(document: LegalDocument) {
  return async function generateMetadata({ params }: LegalPageProps): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations({ locale, namespace: 'legal' });
    const { markdown } = await readLegalText(document, locale);
    return {
      title: t(document),
      ...(openMarkers(markdown).length > 0 && { robots: { index: false } }),
    };
  };
}

// Tailwind's reset takes the size off headings and the bullets off lists,
// which a text this long cannot be read without.
const ARTICLE = [
  'mx-auto max-w-prose px-4 py-8 wrap-break-word',
  '[&_h1]:text-3xl [&_h1]:font-bold',
  '[&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold',
  '[&_h3]:mt-6 [&_h3]:font-semibold',
  '[&_:is(p,ul,ol,table)]:mt-4',
  '[&_:is(ul,ol)]:pl-6 [&_ul]:list-disc [&_ol]:list-decimal',
  '[&_a]:underline',
].join(' ');

export function LegalPage({ text }: { text: LegalText }) {
  // The HTML is made of this repository's own files, never of what a visitor sends.
  const html = marked.parse(text.markdown, { async: false });
  return (
    <main>
      <article lang={text.locale} className={ARTICLE} dangerouslySetInnerHTML={{ __html: html }} />
    </main>
  );
}
