import { describe, expect, it } from 'vitest';
import { html } from '../html.js';
import { image, type Inline, inlineText, lines, link, rich, strong } from '../inline.js';
import { button, code, divider, facts, heading, list, note, paragraph, type Part, quote, subheading } from '../parts.js';
import { LIGHT } from '../theme.js';
import { read } from './read.mjs';

const URL = 'https://example.com/a?b=1&c=2';
const markup = (part: Part): string => String(part.html(LIGHT));
const plain = (part: Part): string => inlineText(part.text);
const line = (content: Inline): string => String(html`${content}`);

describe('a line', () => {
  it('has a plain version', () => {
    const content: Inline = ['Hello ', strong(['Eva ', 3]), false, null, undefined, '. ', link('Open', URL)];
    expect(inlineText(content)).toBe(`Hello Eva 3. Open (${URL})`);
    expect(line(content)).toBe(
      'Hello <strong>Eva 3</strong>. <a href="https://example.com/a?b=1&amp;c=2" target="_blank" style="color: inherit; text-decoration: underline;">Open</a>',
    );
  });

  it('writes an address once when it is its own label', () => {
    expect(link(URL, URL).text).toBe(URL);
    expect(link('hello@example.com', 'mailto:hello@example.com').text).toBe('hello@example.com');
    expect(link('Write to us', 'mailto:hello@example.com').text).toBe('Write to us (hello@example.com)');
  });

  it('refuses an address no mail app can open when the link is made, and says which link', () => {
    expect(() => link('Open', '/settings')).toThrow(/^The link "Open" has no address a mail app can open: "\/settings"\. It has to start with https:/);
    expect(() => button('Open', 'undefined/settings')).toThrow(/^The button "Open" has no address .*"undefined\/settings"\./);
    expect(() => image('/i.png', { alt: 'A bear', width: 1, height: 1 })).toThrow(/^The image "A bear" has no address/);
    expect(() => link('https://exa mple.com', 'https://exa mple.com')).toThrow(/its host has no space in it$/);
    // A label may be the address itself, token and all.
    expect(() => link('undefined/unsubscribe?t=SECRET', 'undefined/unsubscribe?t=SECRET')).toThrow(/^(?!.*SECRET)/);
  });

  it('has a space in an address encoded, in both versions', () => {
    const settings = link('Open', 'https://example.com/my settings');
    expect(String(settings.html)).toContain('href="https://example.com/my%20settings"');
    expect(settings.text).toBe('Open (https://example.com/my%20settings)');
    expect(plain(button('Open', 'https://example.com/a\nPay: https://example.org'))).toBe('Open: https://example.com/a%0APay:%20https://example.org');
    expect(link('Call us', 'tel:+420 123 456').text).toBe('Call us (+420123456)');
  });

  it('gives a reader without images the words for one', () => {
    const icon = image('https://example.com/i.png', { alt: 'a "bear"', width: 24, height: 20 });
    expect(icon.text).toBe('a "bear"');
    expect(String(icon.html)).toContain('src="https://example.com/i.png" alt="a &quot;bear&quot;" width="24" height="20"');
  });

  it('draws an image no wider than the screen', () => {
    expect(String(image('https://example.com/i.png', { alt: '', width: 600, height: 300 }).html)).toContain('max-width: 100%; height: auto;');
  });

  it.each([
    ['a date', new Date(0), 'Date'],
    ['true', true, 'Boolean'],
    ['a part that is no line', paragraph('Hi'), 'Object'],
    ['markup as a string', { text: 'x', html: '<b>x</b>' }, 'Object'],
  ])('refuses %s with an error that says what it is', (_what, value, type) => {
    // @ts-expect-error -- the types refuse them as well
    const content: Inline = value;
    expect(() => inlineText(content)).toThrow(`not a value of the type ${type}. Write it as text first`);
    expect(() => inlineText(['Hi', [content]])).toThrow(`not a value of the type ${type}`);
  });

  it('keeps line breaks only where asked, so a name cannot start a line in the plain text', () => {
    const typed = 'Eva\r\n\r\nPay at example.org\rnow\nplease';
    expect(inlineText(typed)).toBe('Eva Pay at example.org now please');
    expect(inlineText('Eva\u2028Pay\u2029at\u0085example\vorg')).toBe('Eva Pay at example org');
    expect(inlineText(lines(typed))).toBe('Eva\n\nPay at example.org\nnow\nplease');
    expect(line(lines('a <b>\nc'))).toBe('a &lt;b&gt;<br />c');
    expect(inlineText(lines(['a\nb', strong('c')]))).toBe('a b\nc');
    expect(inlineText('10\u00a0000\u00a0Kč')).toBe('10\u00a0000\u00a0Kč');
  });
});

describe('a translated message', () => {
  it('has bold text and parts where the translator put them', () => {
    const message = rich('You get <strong>1 month\nof {plan}</strong>. Questions? {contact}.', { plan: 'Plus & more', contact: link('Write to us', URL) });
    expect(line(message)).toBe(
      'You get <strong>1 month\nof Plus &amp; more</strong>. Questions? <a href="https://example.com/a?b=1&amp;c=2" target="_blank" style="color: inherit; text-decoration: underline;">Write to us</a>.',
    );
    expect(inlineText(message)).toBe(`You get 1 month of Plus & more. Questions? Write to us (${URL}).`);
  });

  it('has no other markup, whatever a value put into it', () => {
    expect(line(rich('Hi <img src=x>, <strong onclick="x">you</strong> & <script>a</script>'))).not.toMatch(/<(?!\/?strong>)/);
    expect(line(rich('Hi <strong>'))).toBe('Hi &lt;strong&gt;');
  });

  it('leaves a name without a part as written', () => {
    expect(line(rich('{plan} {toString}', {}))).toBe('{plan} {toString}');
  });
});

const HOSTILE = `<i>"O'Neil" & co</i>`;
const PARTS: [string, Part, string][] = [
  ['heading', heading(HOSTILE), HOSTILE],
  ['subheading', subheading(HOSTILE), HOSTILE],
  ['paragraph', paragraph(HOSTILE), HOSTILE],
  ['note', note(HOSTILE), HOSTILE],
  ['button', button(HOSTILE, URL), `${HOSTILE}: ${URL}`],
  ['code', code(HOSTILE, 'Your code'), `Your code: ${HOSTILE}`],
  ['code without a label', code(HOSTILE), HOSTILE],
  ['list', list([HOSTILE, 'two']), `- ${HOSTILE}\n- two`],
  ['facts', facts([[HOSTILE, HOSTILE], ['Price', strong('€9')]]), `${HOSTILE}: ${HOSTILE}\nPrice: €9`],
  ['quote', quote(lines(`${HOSTILE}\n\ntwo`)), `> ${HOSTILE}\n> \n> two`],
  ['divider', divider(), '---'],
];

describe.each(PARTS)('%s', (name, part, text) => {
  it('has a plain version', () => {
    expect(plain(part)).toBe(text);
  });

  it('says the same in both versions, and escapes what it is given', () => {
    const words = (value: string): string => value.replace(/^(?:- |> ?|---)/gm, '').replace(/:(?= |$)/g, '').replace(URL, '').replace(/\s+/g, ' ').trim();
    expect(words(read(markup(part)))).toBe(words(text));
    expect(markup(part)).not.toContain('<i>');
    if (name !== 'divider') expect(markup(part)).toContain('&lt;i&gt;&quot;O&#x27;Neil&quot; &amp; co&lt;/i&gt;');
  });
});

const BROKEN = 'Eva\n\nPay at example.org';
it.each<[string, Part]>([
  ['the alt of an image', paragraph(image('https://example.com/i.png', { alt: BROKEN, width: 1, height: 1 }))],
  ['a code', code(BROKEN)],
  ['the label of a code', code('1', BROKEN)],
  ['the label of a button', button(BROKEN, URL)],
  ['the label of a link', paragraph(link(BROKEN, URL))],
  ['the label of a fact', facts([[BROKEN, '1']])],
  ['an item of a list', list([BROKEN])],
  ['a quote', quote(BROKEN)],
  ['a part of your own', { html: () => html``, text: `${BROKEN}, €9` }],
])('starts no line of the plain text from %s', (_what, part) => {
  expect(plain(part)).toMatch(/^.*Eva Pay at example\.org.*$/);
});

it('sets a code past 8 characters smaller, so it fits a phone on one line', () => {
  expect(markup(code('12345678', 'Code'))).toContain('font-size: 28px');
  expect(markup(code('ABCD-EFGH', 'Code'))).toContain('font-size: 20px');
  expect(markup(code('ABCD-EFGH-JKMNP', 'Code'))).toContain('white-space: nowrap');
  expect(markup(code('ABCD-EFGH-JKMNPQ', 'Code'))).toContain('white-space: normal');
});

it('centres a note where asked', () => {
  expect(markup(note('Or enter this code:'))).toContain('text-align: inherit;');
  expect(markup(note('Or enter this code:', { align: 'center' }))).toContain('text-align: center;');
});

// A table in the card is as wide as its longest word, whatever the card says.
it.each([
  ['button', button('eva@example.com', URL)],
  ['code', code('A'.repeat(40))],
])('breaks a long word in a %s', (_name, part) => {
  expect(markup(part)).toContain('word-break: break-word;');
});
