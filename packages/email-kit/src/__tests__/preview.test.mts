import { expect, it } from 'vitest';
import { defineBrand } from '../brand.js';
import { email } from '../email.js';
import { paragraph } from '../parts.js';
import { previewPage } from '../preview.js';

const sample = (text: string) =>
  email({
    brand: defineBrand({ name: 'Example' }),
    lang: 'en',
    subject: `<${text}>`,
    parts: [paragraph(text)],
    unsubscribe: { label: 'Unsubscribe', url: 'https://example.com/u', oneClick: true },
  });
const page = previewPage({ welcome: sample('Hello'), '<goodbye>': sample('Goodbye') });
const decode = (value: string): string =>
  value.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&');
const frames = [...page.matchAll(/<iframe title="([^"]*)" width="(\d+)"[^>]*srcdoc="([^"]*)"/g)].map(([, title, width, srcdoc]) => ({
  title: decode(title!),
  width,
  document: decode(srcdoc!),
}));

it('shows each email at two widths, in light and dark', () => {
  expect(frames.map(({ title, width }) => [title, width])).toEqual(
    ['welcome', '<goodbye>'].flatMap((name) =>
      ['390', '700'].flatMap((width) => ['light', 'dark'].map((scheme) => [`${name}, ${width} px, ${scheme}`, width])),
    ),
  );
  for (const { title, document } of frames) expect(document).toContain(title.startsWith('welcome') ? '>Hello</p>' : '>Goodbye</p>');
});

it('shows a scheme whatever the computer it is opened on is set to', () => {
  for (const { title, document } of frames) {
    expect(document).not.toContain('prefers-color-scheme');
    expect(document).not.toContain('light dark');
    expect(document).toContain(title.endsWith('dark') ? '@media all {' : '@media not all {');
    expect(document).toContain(`:root { color-scheme: ${title.endsWith('dark') ? 'dark' : 'light'}; }`);
  }
});

it('shows the subject, the headers and the plain text, escaped', () => {
  expect(page).toContain('<strong>Subject:</strong> &lt;Hello&gt;');
  expect(page).toContain('<strong>List-Unsubscribe-Post:</strong> List-Unsubscribe=One-Click');
  expect(page).toContain('<pre>Goodbye\n\nUnsubscribe: https://example.com/u\n</pre>');
  expect(page).toContain('<a href="#email-1">&lt;goodbye&gt;</a>');
  expect(page).toContain('<section id="email-1">');
});

it('runs no script, its own or an email\'s', () => {
  expect(page).not.toContain('<script');
  expect(page.match(/<iframe /g)).toHaveLength(8);
  expect(page.match(/sandbox="allow-popups allow-popups-to-escape-sandbox"/g)).toHaveLength(8);
});
