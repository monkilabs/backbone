# @monkilabs/email-kit

What every app's emails have in common: a layout for a phone and a computer, light
and dark, the plain-text version, the footer, the unsubscribe headers, and a page to
look at them all. Every value is escaped, because nothing takes a string as markup.

It sends nothing. Your app brings the brand, the words and the sender.

```bash
npm install @monkilabs/email-kit
```

```ts
import { button, code, defineBrand, type Email, email, heading, note, paragraph } from '@monkilabs/email-kit';

const brand = defineBrand({
  name: 'Example',
  logo: { src: 'https://example.com/email-logo.png', width: 160 },
  colors: { button: '#0f4c81' },
  darkColors: { button: '#8ec5f4', buttonText: '#0b1a26', buttonRing: '#8ec5f4' },
  footer: {
    links: [{ label: 'Settings', url: 'https://example.com/settings' }],
    lines: ['Example Ltd', 'Main Street 1, 110 00 Prague'],
  },
});

export const verificationEmail = (name: string, value: string): Email =>
  email({
    brand,
    lang: 'en',
    subject: 'Confirm your email',
    preheader: `Your code: ${value}`,
    parts: [
      heading(`Welcome, ${name}`),
      paragraph('Confirm your address to start.'),
      button('Confirm', `https://example.com/verify?code=${value}`),
      note('Or enter this code:', { align: 'center' }),
      code(value, 'Your code'),
    ],
  });
```

The answer is `{ subject, html, text, headers }`. Give all four to your sender.

## What throws, and when

**Call `defineBrand` where a module is loaded, not where an email is made.** It checks
the logo, the colours, the font and the footer, and throws with the name of what is
wrong. That stops the first test and the start of the app. After it, no email is lost
over a link in its footer. Build the addresses of the logo or the footer from the same
base address as your buttons, and a missing one shows at the start too.

What is made once also stays: a year in the footer is the year the app started. Leave
it out, or make the brand again when the year changes.

An email itself throws only for what is in it: a button, a link or an image without a
full address, or a value that is no text, such as a `Date`. The error names it:

> The button "Confirm" has no address a mail app can open: "undefined/verify?cod…"

The unsubscribe link throws too, since an email that has to offer one must not go out
without it.

An address starts with `https://`, `http://`, `mailto:` or `tel:`, and an image's with
the first two. A space in it is encoded.

## Parts

Each part has both versions, so the HTML and the plain text say the same.

| Part | In the HTML | In the plain text |
|------|-------------|-------------------|
| `heading(line)`, `subheading(line)` | An `h2`, an `h3` | The line |
| `paragraph(line)`, `note(line)` | Text, and small print. `note(line, { align: 'center' })` sits with a button or a code | The line |
| `button(label, url)` | A centred button | `label: url` |
| `code(value, label?)` | A box. A code of up to 15 characters stays on one line | `label: value` |
| `list([line, …])` | Bullets | `- line` |
| `facts([[label, line], …])` | `label: line`, the label bold | `label: line` |
| `quote(line)` | A quotation | `> line` |
| `divider()` | A rule | `---` |

A `line` is text, or a list of text and these:

| | |
|-|-|
| `strong(line)` | Bold |
| `link(label, url)` | A link. The plain text has the address in brackets |
| `image(src, { alt, width, height })` | An image in the line, no wider than the screen |
| `lines(text)`, `lines([line, …])` | Text somebody typed, with its line breaks, or a line for each. Everywhere else a line break is a space, so a name cannot start a line of its own |
| `rich(message, { name: line })` | A translated message: `<strong>` in it is bold, and `{name}` becomes the line you give |

Null, undefined and false leave nothing, in a line and between parts:
`[isGift && paragraph('…')]`.

`lang` is required, because a screen reader picks its voice by it.

The name in the header is not in the plain text: a mail app shows the sender's name
over it. The footer is in both.

## A part of your own

A part is an object with `html` and `text`. Write its markup with the `html` tag:

```ts
import { html, type Part } from '@monkilabs/email-kit';

export const offer = (title: string, price: string, url: string): Part => ({
  html: ({ line, text }) => html`<div class="ek-line" style="margin: 0 0 16px; border: 1px solid ${line}; border-radius: 8px; padding: 16px; color: ${text};">
    <a href="${url}" style="color: inherit;">${title}</a><br />
    <span class="ek-muted">${price}</span>
  </div>`,
  text: `${title}, ${price}: ${url}`,
});
```

`text` is a line like the others, so a line break in the title is a space there. Give
`lines([title, price])` for two lines.

What stands between `${` and `}` is escaped, and what `html` returned goes in as it
is. Escaping is not enough everywhere, so the tag throws for what it does not know:

| | |
|-|-|
| A tag | Starts and ends in one template. Every attribute has quotes and a space before it, and a value stands inside the quotes |
| Elements | Those for text, lists, tables and images. No `style`, `script`, `svg`, `form` or `meta` |
| `href`, `src`, `background`, `cite` | A full address, checked as a whole, also where no value is in it. `&` is written `&amp;`, and no other character reference |
| `style` | A value has letters, digits, spaces and `# % . , - _`: a colour, a size, a font. Not a declaration or a `url()` |
| Other attributes | A value goes into those that are shown or measured, such as `alt`, `title`, `width`, `class`, `lang`, `aria-…` and `data-…`. Not into `srcset`, `target` or one the tag does not know. No attribute starts with `on` |
| Comments | No value, so none in a part for Outlook alone either |
| `<` as a character | Written `&lt;` |

A mistake in the template throws whatever its values are, so one test that renders the
part finds it. What this cannot see is meaning: an `https` address from a stranger is
still an address.

The function gets the light colours. In dark mode all text in the card takes the dark
text colour, and these classes do the rest: `ek-muted` for quiet text, `ek-line` for a
border, `ek-box` for a background with a border, `ek-button` for a button's cell.
A background without one of them stays light under light text.

A long address breaks where the line ends. In columns of your own it does not, since
there it would break ordinary words too: put `word-break: break-word` on the cell
that needs it.

`inlineText(line)` is the plain text of a line, for a part that takes one.

## Unsubscribe

```ts
import { defineBrand, email, paragraph } from '@monkilabs/email-kit';

const brand = defineBrand({ name: 'Example' });

export const news = (unsubscribeUrl: string) =>
  email({
    brand,
    lang: 'en',
    subject: 'What is new',
    parts: [paragraph('Two things.')],
    unsubscribe: { label: 'Unsubscribe', url: unsubscribeUrl, oneClick: true },
  });
```

This puts the link in the footer and the address in `headers`, for the button Gmail and
others show by the sender. Set `oneClick` to true only when a POST to that address
unsubscribes at once, with no sign-in and no question
([RFC 8058](https://www.rfc-editor.org/rfc/rfc8058)). The RFC also wants both headers
in the DKIM signature, which is your email service's work.

`@monkilabs/convex-kit/unsubscribe` signs and reads the token in such a link.
`unsubscribeHeaders({ url, oneClick })` gives the headers alone.

## Look at them

`previewPage` puts every email you give it on one page: 390 and 700 px wide, light and
dark, with the subject, headers and plain text. Write it to a file and open that, or
serve it from a route that exists in development only:

```ts
import { writeFileSync } from 'node:fs';
import { previewPage } from '@monkilabs/email-kit';

writeFileSync('emails.html', previewPage({ verification: verificationEmail('Eva', '123456') }));
```

**A browser is not a mail app.** The layout was looked at in Chromium only, at 320,
390 and 700 px, light and dark. It was not looked at in Gmail, Apple Mail or Outlook.
What keeps a long address from widening the email works in Gmail, Apple Mail, Yahoo and
Outlook.com, according to [caniemail.com](https://www.caniemail.com). Outlook for Windows
and for Android do not know `word-wrap`, so a very long word can widen the email there.
Most versions for Windows do not know `max-width` either, so they get a table of a fixed
width. Send yourself one email of each kind before you trust a new brand.

## The brand

`defineBrand` takes these. An app with several languages makes one brand for each, with
the footer in it.

| | |
|-|-|
| `name` | In the header, or the logo's `alt` |
| `logo` | `{ src, width }`. One image for the light and the dark card |
| `colors`, `darkColors` | Any of `page`, `card`, `heading`, `text`, `muted`, `line`, `box`, `boxLine`, `button`, `buttonText`, `buttonRing`, as `#rrggbb` |
| `font` | A `font-family` list |
| `width` | Of the card, 480 px by default |
| `footer` | `{ links: [{ label, url }], lines: [line, …] }`: who sends this, and where to change what they send |

The default colours are greys, with at least 4.5:1 for text. Yours are not checked.

`buttonRing` is for Gmail and Outlook, which darken an email themselves and leave a dark
button on a near-black card. A strong colour or a middle grey stays visible there.

## Where it runs

Node.js 22 or newer, Convex functions, edge functions and browsers. It has no
dependencies and uses nothing but the language. It is CommonJS, which `import` and
`require` both load, Jest included.

## Move an app to it

This finds the places:

```bash
git grep -nE 'escapeHtml|<!DOCTYPE|List-Unsubscribe' -- '*.ts' '*.tsx'
```

1. Install the package, and define your brand and footer in one module.
2. Rebuild one email from parts. Compare its words and links with the old one in a
   test, and look at it on the preview page.
3. **Pass the values as they are.** Delete each `escapeHtml` on the way to an email, or
   `O'Brien` arrives as `O&#x27;Brien`. A translation with `<strong>` goes through `rich`.
4. Delete the old layout and the hand-written plain text, and give your sender `text`
   and `headers`.
5. Serve the preview page in development, with one sample of every email.

The HTML will not be the same byte for byte: quotes in your words are escaped, and the
space between parts is the layout's.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
