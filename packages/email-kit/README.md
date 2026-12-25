# @monkilabs/email-kit

What every app's emails have in common: a layout that holds in mail apps, light and
dark, the plain-text version, the footer, the unsubscribe headers, and a page to
look at them all. Every value is escaped, because nothing takes a string as markup.

It sends nothing. Your app brings the brand, the words and the sender.

```bash
npm install @monkilabs/email-kit
```

```ts
import { button, code, type Email, email, type EmailOptions, heading, note, paragraph } from '@monkilabs/email-kit';

/** Every email of the app goes through here, so all have its brand and footer. */
function appEmail(options: Omit<EmailOptions, 'brand' | 'footer'>): Email {
  return email({
    ...options,
    brand: {
      name: 'Example',
      logo: { src: 'https://example.com/email-logo.png', width: 160 },
      colors: { button: '#0f4c81' },
      darkColors: { button: '#8ec5f4', buttonText: '#0b1a26', buttonRing: '#8ec5f4' },
    },
    footer: { lines: [`© ${new Date().getUTCFullYear()} Example Ltd`, 'Main Street 1, 110 00 Prague'] },
  });
}

export const verificationEmail = (name: string, value: string): Email =>
  appEmail({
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

## Parts

Each part has both versions, so the HTML and the plain text say the same.

| Part | In the HTML | In the plain text |
|------|-------------|-------------------|
| `heading(line)`, `subheading(line)` | An `h2`, an `h3` | The line |
| `paragraph(line)`, `note(line)` | Text, and small print. `note(line, { align: 'center' })` sits with a button or a code | The line |
| `button(label, url)` | A centred button | `label: url` |
| `code(value, label?)` | A box that never breaks the code | `label: value` |
| `list([line, …])` | Bullets | `- line` |
| `facts([[label, line], …])` | `label: line`, the label bold | `label: line` |
| `quote(line)` | A quotation | `> line` |
| `divider()` | A rule | `---` |

A `line` is text, or a list of text and these:

| | |
|-|-|
| `strong(line)` | Bold |
| `link(label, url)` | A link. The plain text has the address in brackets |
| `image(src, { alt, width, height })` | A small image in the line |
| `lines(text)` | Text somebody typed, with its line breaks. Without it a line break is a space, so a name cannot start a line of its own |
| `rich(message, { name: line })` | A translated message: `<strong>` in it is bold, and `{name}` becomes the line you give |

Null, undefined and false leave nothing, in a line and between parts:
`[isGift && paragraph('…')]`.

`lang` is required, because a screen reader picks its voice by it. An address has to
be `http`, `https`, `mailto` or `tel`, in full. Anything else throws, `undefined/settings`
included.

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

What stands between `${` and `}` is escaped, and what `html` returned goes in as it
is. There is no way round it: a string never becomes markup. The tag throws where
escaping is not enough, which is an attribute without quotes, and an `href` or `src`
that is not a full address.

The function gets the light colours. In dark mode all text in the card takes the dark
text colour, and these classes do the rest: `ek-muted` for quiet text, `ek-line` for a
border, `ek-box` for a background with a border, `ek-button` for a button's cell.
A background without one of them stays light under light text.

`inlineText(line)` is the plain text of a line, for a part that takes one.

## Unsubscribe

```ts
import { email, paragraph } from '@monkilabs/email-kit';

export const news = (unsubscribeUrl: string) =>
  email({
    brand: { name: 'Example' },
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

A browser is not a mail app. Send yourself one email of each kind before you trust a
new brand in Gmail and Outlook.

## The brand

| | |
|-|-|
| `name` | In the header, or the logo's `alt` |
| `logo` | `{ src, width }`. One image for the light and the dark card |
| `colors`, `darkColors` | Any of `page`, `card`, `heading`, `text`, `muted`, `line`, `box`, `boxLine`, `button`, `buttonText`, `buttonRing`, as `#rrggbb` |
| `font` | A `font-family` list |
| `width` | Of the card, 480 px by default |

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

1. Install the package, and write the one function that adds your brand and footer.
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
