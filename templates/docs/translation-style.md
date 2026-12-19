# Translation style

How {{projectName}} addresses its readers in every language. It applies to the
web app's catalogs (`apps/web/messages/`) and to any other copy a user reads
(emails, notifications). Translators follow it, and so does anyone, person or
agent, who writes or edits a message.

The tables below are this app's to fill in. Until they are, a new message
copies the register of the messages around it.

## Who each screen speaks to

Decide by the screen or email that shows a string, not by the key's
namespace. Name each audience once (customers and staff, parents and
children, buyers and sellers) and list where it is addressed:

| Audience | Screens and emails |
|---|---|
| _audience_ | _the screens that speak to it_ |

A message rendered for more than one audience is phrased without a pronoun:
an infinitive, a noun, or "let's …".

## Register map

One row per language the app ships, one column per audience: write the form
of "you" each audience gets (formal or informal), with its pronoun, such as
"formal (Sie / Ihr)" or "informal (tykání)". A language with one form for
everyone (English, or the Scandinavian "du") says so once. Rename the columns
to the audiences above; with one audience, keep one.

| Language | _Audience 1_ | _Audience 2_ |
|---|---|---|
{{registerMapRows}}

## Details

* **The register follows into the whole sentence:** verbs, imperatives,
  possessives, reflexives and greetings, not only the pronoun.
* **Buttons are commands the user gives the app**, not address. Keep each
  language's UI convention: an infinitive or a noun in some languages, the
  imperative in others.
* **The user's own voice is not address:** "Remind me", "Create my account"
  keep their first person.
* **Placeholders and examples** use a neutral name (`name@example.com`), not
  a pronoun.
* **A placeholder never runs into the next word.** Write `{email} gesendet`,
  not `{email}gesendet`, which renders as "anna@example.comgesendet".
  Languages written without spaces between words are exempt.
* **A plural carries every form its language gives a count:** Czech, Slovak
  and Croatian add `few` to `one` and `other`; Polish, Russian and Ukrainian
  add `few` and `many`. An exact branch such as `=0 {None}` does not replace
  a form.
* **Progress labels are a word and an ellipsis** ("Sending…"), with the single
  character "…", not three dots.
* **The product's name** is written the same way in every language.

## Checks

Nothing checks the register automatically: review it by hand in every
translation.
<!-- >>> i18n -->
`translations.yml` fails a pull request when a catalog lacks a key `en.json`
has, holds one it lacks, leaves a message empty, breaks a message's ICU syntax
or changes its arguments, or gives a plural a form its language does not have.

Translations are made in Tolgee and pulled into the repo; the
[Tolgee runbook](../scripts/tolgee/README.md) says how, and which repo edits
the pull keeps.
<!-- <<< i18n -->
