import { expect, it } from 'vitest';
import { type BrandOptions, defineBrand } from '../brand.js';
import { email } from '../email.js';
import { code } from '../parts.js';

const NAME = { name: 'Example' };
const send = (options: Partial<BrandOptions>) => email({ brand: defineBrand({ ...NAME, ...options }), lang: 'en', subject: 'Your code', parts: [code('123456')] });

it.each<[string, Partial<BrandOptions>, RegExp]>([
  ['no name', { name: ' ' }, /^A brand needs a name$/],
  ['a logo without an address', { logo: { src: '/logo.png', width: 100 } }, /^The logo has no address a mail app can open: "\/logo\.png"/],
  ['a logo from an address for writing', { logo: { src: 'mailto:logo@example.com', width: 100 } }, /^The logo has no address/],
  ['a logo of no whole width', { logo: { src: 'https://example.com/l.png', width: 10.5 } }, /^The width of the logo is "10\.5"/],
  ['a card of no width', { width: 0 }, /^The width of the card is "0", and has to be a whole number of pixels/],
  ['a font that would add to the style', { font: 'Arial; background: url(x)' }, /^font: "Arial; background: u…" is not a list of font names/],
  ['a font with a quote left open', { font: "'Arial, serif" }, /^font: /],
  ['a footer link without an address', { footer: { links: [{ label: 'Settings', url: 'undefined/settings' }] } }, /^The footer link "Settings" has no address .*"undefined\/settings"/],
  ...['red', 'oklch(0.5 0.1 200)', '#12345', '#fff; } .x {', '</style><script>'].flatMap((color): [string, Partial<BrandOptions>, RegExp][] => [
    [`the colour ${color}`, { colors: { card: color } }, /^card: .* is not a colour/],
    [`the dark colour ${color}`, { darkColors: { card: color } }, /^card: .* is not a colour/],
  ]),
])('refuses %s where the brand is made, before there is an email to lose', (_what, options, error) => {
  expect(() => defineBrand({ ...NAME, ...options })).toThrow(error);
});

it('refuses what the types refuse as well, for an app without them', () => {
  // @ts-expect-error -- it would add to the style
  expect(() => defineBrand({ ...NAME, width: '1px; background: url(x)' })).toThrow(/^The width of the card is "1px; background: url…"/);
  // @ts-expect-error -- it would throw in each email
  expect(() => defineBrand({ ...NAME, footer: { lines: [new Date(0)] } })).toThrow(/not a value of the type Date/);
  // @ts-expect-error -- from a variable that is not set
  expect(() => defineBrand({ name: undefined })).toThrow(/^A brand needs a name$/);
});

it('encodes a space in an address instead of refusing it', () => {
  const { html, text } = send({ logo: { src: 'https://example.com/my logo.png\n', width: 100 }, footer: { links: [{ label: 'Settings', url: 'https://example.com/my settings' }] } });
  expect(html).toContain('src="https://example.com/my%20logo.png"');
  expect(html).toContain('href="https://example.com/my%20settings"');
  expect(text).toContain('Settings: https://example.com/my%20settings\n');
});

it('takes a list of fonts, with names in quotes', () => {
  expect(send({ font: `Georgia, 'Times New Roman',"Noto Serif", serif` }).html).toContain('font-family: Georgia, &#x27;Times New Roman&#x27;,&quot;Noto Serif&quot;, serif;');
});

it('does not change with the options it was made from', () => {
  const links = [{ label: 'Settings', url: 'https://example.com/settings' }];
  const brand = defineBrand({ ...NAME, footer: { links } });
  links[0]!.url = '/broken';
  links.push({ label: 'Two', url: '/two' });
  expect(email({ brand, lang: 'en', subject: 'Hi', parts: [] }).text).toBe('Settings: https://example.com/settings\n');
});

it('has to be made by defineBrand', () => {
  // @ts-expect-error -- the types refuse it as well
  expect(() => email({ brand: { name: 'Example' }, lang: 'en', subject: 'Hi', parts: [] })).toThrow('comes from defineBrand');
});
