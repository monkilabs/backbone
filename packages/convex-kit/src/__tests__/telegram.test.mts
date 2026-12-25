import { describe, expect, it } from 'vitest';
import { escapeHtml, layOutAlert, withoutAddresses } from '../telegram.js';

describe('layOutAlert', () => {
  it('puts the headline in bold, then the source, then a line per detail, all of it escaped', () => {
    expect(layOutAlert({ headline: 'Payment <failed> & stuck', source: 'Shop (staging)', details: ['TypeError: a < b', 'See https://example.com/?a=1&b=2'] })).toEqual({
      html: '<b>Payment &lt;failed&gt; &amp; stuck</b>\nShop (staging)\nTypeError: a &lt; b\nSee https://example.com/?a=1&amp;b=2',
      text: 'Payment <failed> & stuck\nShop (staging)\nTypeError: a < b\nSee https://example.com/?a=1&b=2',
    });
    expect(layOutAlert({ headline: 'Down', source: 'Shop' }).html).toBe('<b>Down</b>\nShop');
  });

  it('names no address, in the headline or in an error that quotes one', () => {
    const { html, text } = layOutAlert({ headline: 'New: ada@example.com', source: 'Shop', details: ['550 <bob.b+x@mail.example.co.uk> refused', '"to":"eve@example.com",'] });
    for (const shown of [html, text]) expect(shown).not.toMatch(/@/);
    expect(text).toBe('New: <address>\nShop\n550 <<address>> refused\n"to":"<address>",');
  });

  it.each([
    ['many lines', Array.from({ length: 500 }, (_, i) => `line ${i} & more`)],
    ['one long line', ['&'.repeat(9_000)]],
    ['an emoji where it is cut', [`${'x'.repeat(4096 - 1 - 'Down\nShop\n'.length - 1)}\u{1F43B}${'y'.repeat(100)}`]],
  ])('is cut to what Telegram takes, whole tags and characters only: %s', (_what, details) => {
    const { html, text } = layOutAlert({ headline: 'Down', source: 'Shop', details });
    const shown = html.replace(/<\/?b>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    expect(shown.length).toBeLessThanOrEqual(4096);
    expect(shown.length).toBeGreaterThan(4090);
    expect(shown.endsWith('…')).toBe(true);
    expect(text.startsWith(shown.slice(0, -1))).toBe(true);
    expect(() => encodeURIComponent(shown)).not.toThrow();
    expect(html.startsWith('<b>Down</b>\n')).toBe(true);
    expect(text).toContain(details.at(-1));
  });
});

describe('withoutAddresses', () => {
  it.each([
    ['in a URL', 'GET https://example.com/check?email=ada%40example.com&page=2 failed', 'GET https:<address> failed'],
    ['in a URL inside a URL', 'next=%2Fcheck%3Femail%3Dada%2540mail.example.com%26page%3D2', '<address>%26page%3D2'],
    ['in a URL, with a sign that is encoded too', 'to=ada%2Bnews%40example.com', '<address>'],
    ['with a quoted name', 'to "john doe"@example.com, refused', 'to <address>, refused'],
    ['with a quoted name that has an @ and a quote in it', 'to "j@\\"d"@example.com', 'to <address>'],
    ['with a quoted name, inside JSON', JSON.stringify({ to: '"john doe"@example.com' }), '{"to":<address>"}'],
  ])('finds an address %s', (_where, text, clean) => {
    expect(withoutAddresses(text)).toBe(clean);
  });

  it('leaves what is no address', () => {
    const text = 'Look at @scope/package@1.2.3, a@b, 5 @ 3.50 and @someone';
    expect(withoutAddresses(text)).toBe('Look at @scope/package@1.2.3, a@b, 5 @ 3.50 and @someone');
  });

  it('is quick on a long text without spaces', () => {
    const start = performance.now();
    withoutAddresses('x'.repeat(300_000));
    for (const part of ['x@', 'x%40', '%2540', '"', '"\\', '\\"', 'x"@']) withoutAddresses(part.repeat(50_000));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

it('escapeHtml leaves nothing Telegram would read as markup', () => {
  expect(escapeHtml('<a href="x">&amp;</a>')).toBe('&lt;a href="x"&gt;&amp;amp;&lt;/a&gt;');
});
