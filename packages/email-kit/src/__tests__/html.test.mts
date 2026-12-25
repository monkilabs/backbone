import { expect, it } from 'vitest';
import { type Fill, html } from '../html.js';

const HOSTILE = `<img src=x onerror="alert('1')"> & co`;
const ESCAPED = '&lt;img src=x onerror=&quot;alert(&#x27;1&#x27;)&quot;&gt; &amp; co';

it('escapes a value between tags and in an attribute', () => {
  expect(String(html`<p title="${HOSTILE}">${HOSTILE}</p>`)).toBe(`<p title="${ESCAPED}">${ESCAPED}</p>`);
  expect(String(html`<p title='${HOSTILE}'></p>`)).toBe(`<p title='${ESCAPED}'></p>`);
});

it('escapes once: what html returned goes in as it is, in a list and as a part of a line too', () => {
  const name = html`<b>${'<Eva>'}</b>`;
  expect(String(html`<p>${name}${[name, '&', [3]]}${{ html: name }}</p>`)).toBe('<p><b>&lt;Eva&gt;</b><b>&lt;Eva&gt;</b>&amp;3<b>&lt;Eva&gt;</b></p>');
});

it('leaves nothing for null, undefined and false, and writes a zero', () => {
  expect(String(html`[${null}${undefined}${false}${0}${''}]`)).toBe('[0]');
});

it.each([
  ['an object from a request that looks like markup', { html: '<script>' }],
  ['any other object', { name: 'Eva' }],
  ['a date', new Date(0)],
])('refuses %s', (_what, value) => {
  // @ts-expect-error -- the types refuse them as well
  const fill: Fill = value;
  expect(() => html`<p>${fill}</p>`).toThrow(TypeError);
  expect(() => html`<p title="${fill}"></p>`).toThrow(TypeError);
});

it('refuses to be called as a function, where a value would pass for the markup', () => {
  // @ts-expect-error -- the types refuse it as well
  expect(() => html(['<script>'])).toThrow(/template tag/);
  // @ts-expect-error -- the types refuse it as well
  expect(() => html('<script>')).toThrow(/template tag/);
});

it('refuses a value where escaping is not enough: outside the quotes of an attribute', () => {
  const value = 'x onclick=alert(1)';
  expect(() => html`<p title=${value}>`).toThrow(/quotes: <p title="\$\{…\}"/);
  expect(() => html`<p ${value}>`).toThrow(/quotes/);
  expect(() => html`<${value}>`).toThrow(/quotes/);
  // A quote of the other kind, and a > in the quotes, do not end the attribute.
  expect(String(html`<p title="it's > ${value}" lang="${'cs'}">${value}</p>`)).toBe(`<p title="it's > ${value}" lang="cs">${value}</p>`);
});

it('refuses markup in an attribute', () => {
  expect(() => html`<p title="${html`<b>x</b>`}">`).toThrow(/not markup/);
  expect(() => html`<p title="${['a']}">`).toThrow(/not markup/);
  expect(() => html`<p title="it's > ${html`<b>x</b>`}">`).toThrow(/not markup/);
});

it.each(['https://example.com', 'HTTP://example.com/a?b=1&c=2#d', 'mailto:hello@example.com', 'tel:+420123456789'])('links to %s', (url) => {
  expect(String(html`<a href="${url}">`)).toBe(`<a href="${url.replaceAll('&', '&amp;')}">`);
  expect(String(html`<img alt="" src = '${url}'>`)).toContain(url.replaceAll('&', '&amp;'));
});

it.each(['javascript:alert(1)', ' https://example.com', 'undefined/settings', '/settings', '//example.com', 'https://', 'https:///a', 'https://example.com/a b', 'data:text/html,x', '', undefined, null, 5])(
  'does not link to %j',
  (url) => {
    expect(() => html`<a href="${url}">`).toThrow(/address/);
    expect(() => html`<img alt="" src="${url}">`).toThrow(/address/);
  },
);

it('checks the address only where it begins', () => {
  expect(String(html`<a href="https://example.com/${'a"b'}">${'/settings'}</a>`)).toBe('<a href="https://example.com/a&quot;b">/settings</a>');
  expect(String(html`<a href="${'https://example.com'}${'/a'}">`)).toBe('<a href="https://example.com/a">');
  expect(String(html`<p data-href="${'x'}">`)).toBe('<p data-href="x">');
});

it('names a refused address without the token in it', () => {
  expect(() => html`<a href="${'undefined/unsubscribe?t=SECRET'}">`).toThrow(/^(?!.*SECRET).*undefined\/unsubscrib/);
});
