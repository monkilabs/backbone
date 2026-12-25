import { describe, expect, it } from 'vitest';
import { type Fill, html, page } from '../html.js';

const HOSTILE = `<img src=x onerror="alert('1')"> & co`;
const ESCAPED = '&lt;img src=x onerror=&quot;alert(&#x27;1&#x27;)&quot;&gt; &amp; co';
const ANY = 'anything';
const FULL = 'https://example.com';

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
  expect(String(html`<p title="${null}${undefined}${false}${0}"></p>`)).toBe('<p title="0"></p>');
});

it.each([
  ['an object from a request that looks like markup', { html: '<script>' }, 'Object'],
  ['any other object', { name: 'SECRET' }, 'Object'],
  ['a date', new Date(0), 'Date'],
  ['true', true, 'Boolean'],
  ['a big integer', 5n, 'BigInt'],
  ['a function', () => 'SECRET', 'Function'],
])('refuses %s, and names its type and not what it holds', (_what, value, type) => {
  // @ts-expect-error -- the types refuse them as well
  const fill: Fill = value;
  const error = new RegExp(`^(?!.*SECRET).*not a value of the type ${type}\\.`);
  expect(() => html`<p>${fill}</p>`).toThrow(error);
  expect(() => html`<p title="${fill}"></p>`).toThrow(error);
});

it('refuses to be called as a function, where a value would pass for the markup', () => {
  // @ts-expect-error -- the types refuse it as well
  expect(() => html(['<script>'])).toThrow(/template tag/);
  // @ts-expect-error -- the types refuse it as well
  expect(() => html('<script>')).toThrow(/template tag/);
});

describe('a template', () => {
  // Nothing a value holds is needed for these to throw, so the first test that renders the template finds them.
  it.each([
    ['ends inside a tag', () => html`<a href=`],
    ['ends before the value of an attribute', () => html`<a class`],
    ['ends inside the quotes of an attribute', () => html`<a href="`],
    ['ends inside the name of a tag', () => html`<a`],
    ['ends inside a closing tag', () => html`<b>x</b`],
    ['ends inside a comment', () => html`<!-- x`],
    ['has a value without quotes', () => html`<p title=${ANY}>`],
    ['has a value after text without quotes', () => html`<p title=x${ANY}>`],
    ['has text without quotes', () => html`<td width=100>`],
    ['has a value for an attribute', () => html`<p ${ANY}>`],
    ['has a value for the name of an attribute', () => html`<p ${'title'}="x">`],
    ['has a value in the name of an attribute', () => html`<p data-${'x'}="x">`],
    ['has a value for a tag', () => html`<${'p'}>`],
    ['has a value in the name of a tag', () => html`<h${1}>`],
    ['has a value in a closing tag', () => html`<h1></h${1}>`],
    ['has an attribute in a closing tag', () => html`<b></b title="x">`],
    ['has a value after a tag closed itself', () => html`<br /${ANY}>`],
    ['has no space between two attributes', () => html`<a title="x"href="https://example.com">`],
    ['has a slash for the space', () => html`<img/src="https://example.com/i.png">`],
    ['has a value in a comment', () => html`<!-- ${ANY} -->`],
    ['has a value in a comment for Outlook', () => html`<!--[if mso]><p>${ANY}</p><![endif]-->`],
    ['has a < that starts no tag', () => html`5 < 6`],
    ['has a processing instruction', () => html`<?xml version="1.0"?>`],
    ['has another declaration', () => html`<![CDATA[x]]>`],
    ['has a broken escape', () => html`<p>C:\users</p>`],
    ['has a NUL character', () => html`<p>\0</p>`],
  ])('throws when it %s', (_what, template) => {
    expect(template).toThrow(/^html: /);
  });

  // A browser reads this character as part of a name, so what looks like the
  // start of a quoted value would be the end of an unquoted one.
  it.each([
    ['after the name of the tag', '<p\u00a0title="'],
    ['before the =', '<p title\u00a0="'],
    ['after the =', '<p title=\u00a0"'],
    ['between two attributes', '<p class="a"\u00a0title="'],
  ])('throws for a no-break space %s', (_where, start) => {
    const source = [start, '">x</p>'];
    expect(() => html(Object.assign(source, { raw: source }) as unknown as TemplateStringsArray, 'x onclick=alert(1) ')).toThrow(/^html: /);
  });

  it('is shown in the error, without the values', () => {
    expect(() => html`<b>x</b> <p title=${'SECRET'}>`).toThrow(/quotes: <p title=\$\{…\}>$/);
    expect(() => html`<a href=`).toThrow(/^html: a tag ends in the template it starts in, .*: <a href=$/);
  });

  it.each(['style', 'STYLE', 'script', 'title', 'textarea', 'iframe', 'noscript', 'svg', 'math', 'template', 'object', 'base', 'meta', 'link', 'form', 'my-tag'])(
    'has no <%s>',
    (name) => {
      const source = [`<${name}>`];
      expect(() => html(Object.assign(source, { raw: source }) as unknown as TemplateStringsArray)).toThrow(`has no <${name}>`);
    },
  );

  it('may have a comment, quotes in a text, and a > in quotes', () => {
    expect(String(html`<!-- it's "one --><!--><!---><p title="it's > ${ANY}" lang='${'cs'}'>it's ${'<b>'}</p>`)).toBe(
      `<!-- it's "one --><!--><!---><p title="it's > anything" lang='cs'>it's &lt;b&gt;</p>`,
    );
    expect(String(html`<!-->${'<b>'}<!--->${'<b>'}`)).toBe('<!-->&lt;b&gt;<!--->&lt;b&gt;');
    expect(String(html`<!--[if mso]><table width="1"><tr><td><![endif]--><BR/>${'<'}<hr class = "x" >`)).toContain('<BR/>&lt;<hr class = "x" >');
  });

  it('refuses markup in an attribute', () => {
    expect(() => html`<p title="${html`<b>x</b>`}">`).toThrow(/not markup/);
    expect(() => html`<p title="${['a']}">`).toThrow(/not markup/);
    expect(() => html`<a href="${html`<b>x</b>`}">`).toThrow(/not markup/);
  });
});

describe('an attribute', () => {
  it.each([
    () => html`<p onclick="${ANY}">`,
    () => html`<p ONCLICK="x()">`,
    () => html`<img alt="" srcset="${`${FULL}/a.png 2x`}">`,
    () => html`<p action="${FULL}">`,
    () => html`<p formaction="${FULL}">`,
    () => html`<a xlink:href="${FULL}">`,
    () => html`<a target="${'_blank'}">`,
    () => html`<p unknown="${ANY}">`,
  ])('is refused where escaping is not enough, and where nobody checked that it is: %s', (template) => {
    expect(template).toThrow(/takes no value|runs no script/);
  });

  it('takes a value where it is only shown or measured', () => {
    expect(String(html`<td width="${1}" data-x="${'"'}" aria-label="${'a'}" HEIGHT="${2}">`)).toBe('<td width="1" data-x="&quot;" aria-label="a" HEIGHT="2">');
  });
});

describe('a style', () => {
  it('takes colours, sizes and names', () => {
    expect(String(html`<p style="color: ${'#ff0000'}; margin: 0 ${1.5}em ${'-2%'}; font-family: ${'Segoe UI, sans-serif'}; ${null}">`)).toBe(
      '<p style="color: #ff0000; margin: 0 1.5em -2%; font-family: Segoe UI, sans-serif; ">',
    );
  });

  it.each(['red; display: none', 'color: red', 'a:b', 'url(x)', 'red/**/', '\\72 ed', 'x"y', "x'y", '{', '@import', 'red !important', 'a\nb', '<'])('refuses %j, which could add to it', (value) => {
    expect(() => html`<p style="color: ${value}">`).toThrow(/a value in a style/);
    expect(() => html`<p STYLE = '${value}'>`).toThrow(/a value in a style/);
  });
});

describe('an address', () => {
  it.each([FULL, 'HTTP://example.com/a?b=1&c=2#d', 'https://example.com?a', 'http://localhost:3000/a'])('links to %s, and takes an image from there', (url) => {
    expect(String(html`<a href="${url}">`)).toBe(`<a href="${url.replaceAll('&', '&amp;')}">`);
    expect(String(html`<img alt="" src = '${url}'>`)).toContain(`src = '${url.replaceAll('&', '&amp;')}'`);
    expect(String(html`<td background="${url}">`)).toContain(url.replaceAll('&', '&amp;'));
  });

  it('is written to or called in a link, and is no image', () => {
    expect(String(html`<a href="${'mailto:hello@example.com?subject=Hi there'}">`)).toBe('<a href="mailto:hello@example.com?subject=Hi%20there">');
    expect(String(html`<a href="${'tel:+420 123 456 789'}">`)).toBe('<a href="tel:+420123456789">');
    expect(() => html`<img alt="" src="${'mailto:hello@example.com'}">`).toThrow(/src has no address/);
  });

  it('has a space or a line break in it encoded, and one around it dropped', () => {
    expect(String(html`<a href="${' https://example.com/my settings\u00a0a\nb\u0000\n'}">`)).toBe('<a href="https://example.com/my%20settings%C2%A0a%0Ab%00">');
  });

  const REFUSED = [
    ...['javascript:alert(1)', 'javascript:alert(1)//https://example.com', 'see https://example.com', 'JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,x', 'vbscript:x'],
    ...['undefined/settings', '/settings', '//example.com', '#top', 'example.com', 'https:', 'https://', 'https:///a', 'https:example.com', 'https://exa mple.com', 'mailto:'],
    ...['', ' ', undefined, null, 5],
  ];

  it.each(REFUSED)('is not %j', (url) => {
    expect(() => html`<a href="${url}">`).toThrow(/has no address a mail app can open/);
    expect(() => html`<img alt="" src="${url}">`).toThrow(/has no address a mail app can open/);
  });

  // However it is spelt, what is checked is all of what is written.
  it.each([
    () => html`<a href=" ${'javascript:alert(1)'}">`,
    () => html`<a href="
      ${'javascript:alert(1)'}">`,
    () => html`<a HREF="${'javascript:alert(1)'}">`,
    () => html`<a href
      =
      '${'javascript:alert(1)'}'>`,
    () => html`<a href="java${'script:alert(1)'}">`,
    () => html`<a href="${'java'}${'script:alert(1)'}">`,
    () => html`<a href="javascript:${1}">`,
    () => html`<a href="${''}/settings">`,
    () => html`<a href="/settings">`,
    () => html`<a href="">`,
    () => html`<a href>`,
    () => html`<td background="${'javascript:alert(1)'}">`,
    () => html`<blockquote cite="${'javascript:alert(1)'}">`,
  ])('is checked in %s', (template) => {
    expect(template).toThrow(/has no address a mail app can open/);
  });

  it('is written without character references, so none can hide in it', () => {
    expect(() => html`<a href="&#106;avascript:${1}">`).toThrow(/& is &amp;/);
    expect(() => html`<a href="javascript&colon;${1}">`).toThrow(/& is &amp;/);
    expect(String(html`<a href="https://example.com/?a=1&amp;b=${'&c'}&d">`)).toBe('<a href="https://example.com/?a=1&amp;b=&amp;c&amp;d">');
  });

  it('may be put together', () => {
    expect(String(html`<a href="https://example.com/${'a"b'}">${'/settings'}</a>`)).toBe('<a href="https://example.com/a&quot;b">/settings</a>');
    expect(String(html`<a href="${FULL}${'/a'}">`)).toBe('<a href="https://example.com/a">');
  });

  it('is named without the token in it', () => {
    expect(() => html`<a href="${'undefined/unsubscribe?t=SECRET'}">`).toThrow(/^(?!.*SECRET).*"undefined\/unsubscrib…"/);
  });
});

it('has a looser form for the documents of this package, which still escapes and still wants the quotes', () => {
  expect(String(page`<!DOCTYPE html><title>${'<'}</title><p style="${'a: b;'}" onclick="${'"'}">`)).toBe('<!DOCTYPE html><title>&lt;</title><p style="a: b;" onclick="&quot;">');
  expect(() => page`<p title=${ANY}>`).toThrow(/quotes/);
  expect(() => page`<h${1}>`).toThrow(/quotes/);
  expect(() => html`<!DOCTYPE html>`).toThrow(/^html: /);
});
