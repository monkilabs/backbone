import { expect, it } from 'vitest';
import { type BrandOptions, defineBrand } from '../brand.js';
import { email, type EmailOptions, unsubscribeHeaders } from '../email.js';
import { html } from '../html.js';
import { lines, link, rich } from '../inline.js';
import { button, code, divider, facts, heading, list, note, paragraph, quote, subheading } from '../parts.js';
import { type Colors, DARK, LIGHT } from '../theme.js';
import { read } from './read.mjs';

const URL = 'https://example.com/a?b=1&c=2';
const base: EmailOptions = { brand: defineBrand({ name: 'Example' }), lang: 'en', subject: 'Hello', parts: [paragraph('Hi.')] };

const branded = (options: Partial<BrandOptions>): EmailOptions => ({ ...base, brand: defineBrand({ name: 'Example', ...options }) });

const FOOTER = { links: [{ label: 'Settings', url: 'https://example.com/settings' }], lines: ['© 2026 Example Ltd', 'Main Street 1, 110 00 Prague'] };
const everything: EmailOptions = {
  brand: defineBrand({ name: 'Example', logo: { src: 'https://example.com/logo.png', width: 160 }, footer: FOOTER }),
  lang: 'en',
  subject: 'Your code is 123456',
  preheader: 'Your code: 123456',
  parts: [
    heading('Welcome, Eva'),
    paragraph(rich('You get <strong>one month free</strong>. Questions? {contact}.', { contact: link('Write to us', 'mailto:hello@example.com') })),
    button('Confirm', URL),
    note('Or enter this code:', { align: 'center' }),
    code('123456', 'Your code'),
    quote(lines('Happy birthday!\nLove, Grandma')),
    list(['A story every day', 'Two languages']),
    divider(),
    subheading('Your order'),
    facts([['Plan', 'Plus'], ['Price', '€9.99 a month'], ['Terms', link('Read them', 'https://example.com/terms')]]),
  ],
  unsubscribe: { label: 'Unsubscribe', url: 'https://example.com/unsubscribe?t=abc', oneClick: true },
};

// Pinned, so that a change of the markup is seen in review. Open the HTML in a browser.
it('renders an email with every part', async () => {
  const { html: markup, text } = email(everything);
  await expect(markup).toMatchFileSnapshot('everything.html');
  await expect(text).toMatchFileSnapshot('everything.txt');
});

it('says the same in both versions', () => {
  const rendered = email(everything);
  const words = (value: string): string[] =>
    value
      .replace(/(?:: |\()(?:https:\/\/|hello@)[^\s)]+\)?/g, ' ')
      .split(/[\s:.·>-]+/)
      .filter(Boolean)
      .sort();
  expect(words(rendered.text)).toEqual(words(read(rendered.html)));
});

it('escapes the options themselves', () => {
  const hostile = `"><script>'&`;
  const { html: markup } = email({
    brand: defineBrand({ name: hostile, footer: { links: [{ label: hostile, url: `https://example.com/${hostile}` }], lines: [hostile] } }),
    lang: hostile,
    subject: hostile,
    preheader: hostile,
    parts: [],
    unsubscribe: { label: hostile, url: 'https://example.com', oneClick: false },
  });
  expect(markup).not.toContain('<script');
  expect(markup.match(/&quot;&gt;&lt;script&gt;&#x27;&amp;/g)).toHaveLength(9);
});

it('opens both versions with the preheader', () => {
  const rendered = email({ ...base, preheader: 'Your code: 1' });
  expect(read(rendered.html)).toMatch(/^Your code: 1 Example Hi\.$/);
  expect(rendered.text).toBe('Your code: 1\n\nHi.\n');
});

it('leaves out an empty part, and a footer with nothing in it', () => {
  const rendered = email({ ...base, parts: [null, undefined, false, '', paragraph('Hi.')] });
  expect(rendered).toEqual(email(base));
  expect(rendered.text).toBe('Hi.\n');
  expect(rendered.html).not.toContain('class="ek-line');
});

it('takes a part of your own, in the colours of the brand', () => {
  const card = { html: ({ boxLine }: Colors) => html`<div style="border: 1px solid ${boxLine};">${'<3'}</div>`, text: '<3' };
  const rendered = email({ ...branded({ colors: { boxLine: '#abcdef' } }), parts: [card] });
  expect(rendered.html).toContain('<div style="border: 1px solid #abcdef;">&lt;3</div>');
  expect(rendered.text).toBe('<3\n');
});

it('keeps a subject on one line', () => {
  const { subject, html: markup } = email({ ...base, subject: ' Hello Eva\r\nBcc: x@example.com\u2028\u0000! ' });
  expect(subject).toBe('Hello Eva Bcc: x@example.com !');
  expect(markup).toContain(`<title>${subject}</title>`);
});

it('puts the brand in both schemes, the dark one over the inline colours', () => {
  const light = Object.fromEntries(Object.keys(LIGHT).map((name, index) => [name, `#0000${index + 10}`]));
  const dark = Object.fromEntries(Object.keys(DARK).map((name, index) => [name, `#ffff${index + 10}`]));
  const { html: markup } = email({ ...everything, brand: defineBrand({ name: 'Example', width: 560, colors: light, darkColors: dark, footer: FOOTER }) });
  for (const color of [...Object.values(light), ...Object.values(dark)]) expect(markup).toContain(color);
  for (const color of [...Object.values(LIGHT), ...Object.values(DARK)]) expect(markup).not.toContain(color);
  expect(markup).toContain('max-width: 560px');
  expect(markup).toContain('<!--[if mso]><table role="presentation" align="center" width="560"');
  const rules = markup.slice(markup.indexOf('@media'), markup.indexOf('</style>')).match(/[\w-]+: #.*?;/g)!;
  expect(rules.length).toBeGreaterThan(10);
  expect(rules.filter((rule) => !rule.endsWith(' !important;'))).toEqual([]);
});

// These three were measured in a browser, which this suite has not: without any one of them an
// address of 38 characters, or a link, makes the email wider than a phone in some mail app.
it('keeps the card as wide as it is when a word is longer than a line', () => {
  expect(email(base).html).toMatch(/<table class="ek-card"[^>]* width="100%"[^>]*table-layout: fixed; word-wrap: break-word; overflow-wrap: break-word;">/);
});

it('says the language twice, for a mail app that drops the <html> element', () => {
  const { html: markup } = email({ ...base, lang: 'cs' });
  expect(markup).toContain('<html lang="cs">');
  expect(markup).toContain('<table class="ek-page" lang="cs"');
});

it('leaves the name in the header out of the plain text, where the sender\'s name stands above it', () => {
  expect(email(base).html).toContain('>Example</p>');
  expect(email(base).text).not.toContain('Example');
});

const luminance = (color: string): number =>
  [1, 3, 5]
    .map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
const contrast = (a: string, b: string): number => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

it.each([
  ['light', LIGHT],
  ['dark', DARK],
])('has readable default colours, %s', (_scheme, colors) => {
  const pairs: (keyof Colors)[][] = [
    ['heading', 'card'],
    ['text', 'card'],
    ['muted', 'card'],
    ['heading', 'box'],
    ['text', 'box'],
    ['buttonText', 'button'],
  ];
  for (const [text, behind] of pairs) expect(contrast(colors[text!], colors[behind!]), `${text} on ${behind}`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(colors.buttonRing, colors.card)).toBeGreaterThanOrEqual(3);
});

it('sends the unsubscribe link and its headers together, or neither', () => {
  const rendered = email(everything);
  expect(rendered.html).toContain('<a href="https://example.com/unsubscribe?t=abc"');
  expect(rendered.text).toContain('Unsubscribe: https://example.com/unsubscribe?t=abc\n');
  expect(rendered.headers).toEqual({
    'List-Unsubscribe': '<https://example.com/unsubscribe?t=abc>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  });
  expect(email(base).headers).toEqual({});
});

it('has a space in the unsubscribe link encoded in the footer too', () => {
  const rendered = email({ ...base, unsubscribe: { label: 'Unsubscribe', url: 'https://example.com/un subscribe', oneClick: false } });
  expect(rendered.html).toContain('href="https://example.com/un%20subscribe"');
  expect(rendered.text).toContain('Unsubscribe: https://example.com/un%20subscribe\n');
});

it('promises one click only where a POST over https is enough', () => {
  const page = { 'List-Unsubscribe': '<https://example.com/u>' };
  expect(unsubscribeHeaders({ url: 'https://example.com/u', oneClick: false })).toEqual(page);
  expect(unsubscribeHeaders({ url: 'http://localhost:3000/u', oneClick: true })).toEqual({ 'List-Unsubscribe': '<http://localhost:3000/u>' });
});

it.each([
  ['https://example.com/u>, <https://example.org', 'https://example.com/u%3E,%20%3Chttps://example.org'],
  ['https://example.com/u\r\nBcc: x@example.com', 'https://example.com/u%0D%0ABcc:%20x@example.com'],
  ['https://example.com/ž?t=🐻', 'https://example.com/%C5%BE?t=%F0%9F%90%BB'],
])('keeps %j one address in a header', (url, encoded) => {
  expect(unsubscribeHeaders({ url, oneClick: false })).toEqual({ 'List-Unsubscribe': `<${encoded}>` });
});

// Unlike the rest of the frame: an email that has to offer it must not go out without it.
it('sends no email whose unsubscribe link leads nowhere', () => {
  const unsubscribe = { label: 'Unsubscribe', url: 'undefined/u?t=SECRET-TOKEN', oneClick: true };
  expect(() => email({ ...base, unsubscribe })).toThrow(/^(?!.*TOKEN)The unsubscribe link has no address/);
  expect(() => unsubscribeHeaders(unsubscribe)).toThrow(/^The unsubscribe link has no address/);
});
