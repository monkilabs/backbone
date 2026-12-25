import { describe, expect, it } from 'vitest';
import { html } from '../html.js';
import { image, type Inline, inlineText, lines, link, rich, strong } from '../inline.js';
import { button, code, divider, facts, heading, list, note, paragraph, type Part, quote, subheading } from '../parts.js';
import { LIGHT } from '../theme.js';
import { read } from './read.mjs';

const URL = 'https://example.com/a?b=1&c=2';
const markup = (part: Part): string => String(part.html(LIGHT));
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

  it('refuses an address no email can use when the link is made, not when it is rendered', () => {
    expect(() => link('Open', '/settings')).toThrow(/address/);
    expect(() => button('Open', '/settings')).toThrow(/address/);
  });

  it('gives a reader without images the words for one', () => {
    const icon = image('https://example.com/i.png', { alt: 'a "bear"', width: 24, height: 20 });
    expect(icon.text).toBe('a "bear"');
    expect(String(icon.html)).toContain('src="https://example.com/i.png" alt="a &quot;bear&quot;" width="24" height="20"');
  });

  it('keeps line breaks only where asked, so a name cannot start a line in the plain text', () => {
    const typed = 'Eva\r\n\r\nPay at example.org\rnow\nplease';
    expect(inlineText(typed)).toBe('Eva Pay at example.org now please');
    expect(inlineText(lines(typed))).toBe('Eva\n\nPay at example.org\nnow\nplease');
    expect(line(lines('a <b>\nc'))).toBe('a &lt;b&gt;<br />c');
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
    expect(part.text).toBe(text);
  });

  it('says the same in both versions, and escapes what it is given', () => {
    const words = (value: string): string => value.replace(/^(?:- |> ?|---)/gm, '').replace(/:(?= |$)/g, '').replace(URL, '').replace(/\s+/g, ' ').trim();
    expect(words(read(markup(part)))).toBe(words(text));
    expect(markup(part)).not.toContain('<i>');
    if (name !== 'divider') expect(markup(part)).toContain('&lt;i&gt;&quot;O&#x27;Neil&quot; &amp; co&lt;/i&gt;');
  });
});

it('sets a code past 8 characters smaller, so it fits a phone on one line', () => {
  expect(markup(code('12345678', 'Code'))).toContain('font-size: 28px');
  expect(markup(code('ABCD-EFGH', 'Code'))).toContain('font-size: 20px');
});

it('centres a note where asked', () => {
  expect(markup(note('Or enter this code:'))).not.toContain('text-align');
  expect(markup(note('Or enter this code:', { align: 'center' }))).toContain('text-align: center;');
});
