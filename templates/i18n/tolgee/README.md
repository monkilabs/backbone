# Tolgee sync — runbook

Two-way sync between the web app's catalogs (`apps/web/messages/`) and a
[Tolgee](https://tolgee.io) project, on Tolgee Cloud or a server of your own.

* `apps/web/messages/en.json` is the source of truth. Other locales are
  produced by translators in Tolgee and synced back with `i18n-pull`.
* `i18n-push` is automated: it runs from CI on every merge to `main` that
  touches `en.json` (`.github/workflows/i18n-push.yml`).
* `i18n-pull` is manual: run it locally when you want fresh translations in
  the repo, then commit and open a PR.
* Who each screen addresses, and in which register each language does it, is
  in [docs/translation-style.md](../../docs/translation-style.md). Translators
  in Tolgee follow it too.

## Setup

1. Create a project in Tolgee with `en` as its base language and every other
   locale of `apps/web/messages/` as a language. Note its numeric id (in the
   project's URL).
2. Generate a **Project API key** (Project → **Integrate** → **API keys**)
   with the scopes `keys.view`, `keys.edit`, `keys.create`, `keys.delete`,
   `translations.view`, `translations.edit` and `translations.state-edit`.
   A pull needs only the `view` scopes; a push needs the rest.
3. Locally, put the three values in a scoped file, `.env.d/tolgee.env`, and
   run `npm run env:sync`. That regenerates `.env.local` from `.env.d/*.env`
   (never edit `.env.local` itself; see `.env.d/README.md`), and `.envrc`
   loads it into your shell through direnv. The scripts read the environment
   only, not a file:

   ```sh
   # .env.d/tolgee.env
   TOLGEE_URL=https://<your Tolgee server>
   TOLGEE_PROJECT_ID=<the project id>
   TOLGEE_API_KEY=tgpak_…
   ```

   There is no default server: the scripts stop with a list of what is
   missing rather than send the key anywhere. `TOLGEE_URL` must be https;
   plain http is accepted only for a server on this machine (`localhost`,
   `127.0.0.1`, `::1`), since the key travels in a header on every request.
4. In GitHub, set `TOLGEE_URL` and `TOLGEE_PROJECT_ID` as repository
   **variables** and `TOLGEE_API_KEY` as a repository **secret**
   (Settings → Secrets and variables → Actions). `i18n-push.yml` reads them;
   until they are set, its runs fail and say which one is missing.
5. Push the source once: `npx nx run web:i18n-push`. If the repo already
   holds translations (not English placeholders), add `--args="--seed"` to
   that first push; see [Initial seed](#initial-seed-one-time).

## Day-to-day workflow

### You changed copy in `apps/web/messages/en.json`

* Open a PR. Once it merges to `main`, the `i18n push (Tolgee)` workflow
  pushes the changed keys to the `web` namespace. Translations of other
  locales are kept on unchanged keys.
* Keys you removed are deleted from Tolgee too, so translators don't see
  stale strings. The push refuses to delete anything when Tolgee returns a
  shorter key list than it says it has (`page-guard.ts`).
* Add a new key before an existing one, not at the end of its parent: two
  open PRs that both append at the end conflict in every locale file.

### You want the latest translations in the repo

```sh
npx nx run web:i18n-pull --output-style=static
```

Then commit the changed `messages/*.json` files and open a PR.

The pull:

* exports every target locale from Tolgee in one zip,
* fills untranslated keys with the English value from `en.json`, so
  next-intl always gets a complete file,
* **never replaces a translation already in the repo with English**: where
  Tolgee has nothing (or only the English) for a key the repo has
  translated, the repo's value stays, and the pull lists those keys per
  locale. The push sends English only, so a translation typed into a repo
  file reaches Tolgee only when someone enters it there,
* **never takes a translation Tolgee flags outdated**: when a key's English
  changes, Tolgee flags every other language's translation of it, which can
  still carry the old meaning or an old placeholder. The repo's value stays,
  or the English where the repo has none, and the pull lists those keys
  separately until someone translates the current English,
* maps Tolgee's language tags back to the repo's file names
  (`locale-map.ts`),
* sorts keys deeply so diffs stay minimal,
* checks **translation coverage** before writing: a failed run leaves the
  working tree untouched.

### The two coverage numbers

Each locale row prints two percentages:

* **`translated=`**: the share of keys whose value differs from the English
  (an actual translation, not the fallback). **This is the gate**, 50 % by
  default.
* **`keys=`**: keys present in the target over keys in the source.
  Diagnostic only; below 100 % means the export is missing keys, which
  usually points to a filter or namespace mismatch.

The pull fills untranslated keys with English, so a key-count gate would
always read 100 %, even for a language nobody has translated. `translated=`
is what catches that. Override the threshold for one run:

```sh
npx nx run web:i18n-pull --args="--min-coverage=0.8"
```

A new language starts below the gate. Pull it with `--min-coverage=0` until
translators catch up.

### Both directions at once

```sh
npx nx run web:i18n-sync
```

Pushes, then pulls: useful after adding copy, to take whatever Tolgee already
has for it (translation memory, machine translation if configured).

## Initial seed (one-time)

`--seed` uploads the translations already in the non-English files as the
starting translations of a new Tolgee project:

```sh
npx nx run web:i18n-push --args="--seed"
```

Only actual translations go: a value equal to the English is a placeholder
(the scaffold starts every catalog as a copy of `en.json`), and the seed
leaves it out rather than store English as the translation. Run it **once**:
against a project translators already work in, it overwrites their
translations with whatever the files hold.

## Adding a new locale

1. Add the language to the Tolgee project.
2. Add `apps/web/messages/<locale>.json` (a copy of `en.json` will do: the
   pull fills it), and the locale to `locales` in
   `apps/web/src/i18n/routing.ts`.
3. Map it in `REPO_TO_TOLGEE` in [`locale-map.ts`](locale-map.ts): the
   repo's code on the left, Tolgee's tag on the right. `TOLGEE_TARGETS`
   follows from the map, and `locale-map.test.ts` fails until every catalog
   is mapped.
4. Add a row for it to the register map in `docs/translation-style.md`.
5. Pull with `--min-coverage=0` once translations exist.

This covers the web app. The mobile app's copy (with the preset,
`apps/mobile/src/i18n/messages.en.ts`) and the email templates in
`packages/email` stay English: the email package serves English for any
locale it does not list (`normalizeLocale()` in its `templates.ts`), and
Convex falls back to `en` for a user with no saved locale. Translate them
separately when the language should reach them too.

## Adding a new project

Another catalog (an email package's, say) syncs into its own namespace of the
same Tolgee project:

1. Give it a `messages/` directory with at least `en.json`.
2. Add it to `I18N_PROJECTS` in [`projects.ts`](projects.ts), keyed by the
   Nx project that will carry its targets, with a namespace no other entry
   uses.
3. Add `i18n-push`, `i18n-pull` and `i18n-sync` targets to that project's
   `project.json` (copy the `web` ones and change `--project=`).
4. Add its `en.json` to the `paths` of
   [`.github/workflows/i18n-push.yml`](../../.github/workflows/i18n-push.yml)
   and a push step for it. `projects.test.ts` fails until steps 3 and 4 are
   done.

## Rotating the API key

1. In Tolgee, revoke the old key and generate one with the same scopes.
2. Update `TOLGEE_API_KEY` in `.env.d/tolgee.env`, run `npm run env:sync`,
   and update the repository secret.

## Troubleshooting

* **`Missing required environment variable(s)`**: locally, set them in
  `.env.d/tolgee.env` and run `npm run env:sync` (and `direnv allow` if your
  shell has not loaded `.envrc`); in CI, set the repository variables and
  secret.
* **`Missing required --project=<name> argument`**: you ran a script
  directly. Run the Nx target (`npx nx run web:i18n-push`), which passes it.
* **HTTP 401 / 403**: the key lacks a scope. A pull needs `keys.view` and
  `translations.view`; a push needs `keys.edit`, `keys.create`,
  `keys.delete` and `translations.edit`.
* **HTTP 1010 from Cloudflare**: bot management refused the request's
  User-Agent. The client sends its own (`USER_AGENT` in
  [`client.ts`](client.ts)); custom tooling needs one too.
* **`<N> locale(s) below the minimum translation coverage threshold`**:
  translators haven't finished. Wait, lower the threshold for one pull, or
  accept the partial state with `--min-coverage=0`. **No files are written**
  when this fires.
* **`Locale files on disk but not in Tolgee: ...`**: a locale has a file in
  `messages/` but no target language in Tolgee or no mapping in
  `locale-map.ts`. Add both, or delete the file.
* **`No locale files found in the Tolgee export for namespace ...`**: the
  source has not been pushed to that namespace yet. Run `i18n-push` first.
* **Nx hides the scripts' output**: add `--output-style=static`.

## Layout

```
scripts/tolgee/
├── client.ts            HTTP wrapper, env validation, token redaction
├── locale-map.ts        Repo locale codes ↔ Tolgee language tags
├── keys.ts              Flatten/unflatten/sort/parity, and the pull's merge rules
├── projects.ts          Registry of synced catalogs (web, …)
├── page-guard.ts        Refuses a truncated Tolgee page before push deletes anything
├── translations-api.ts  Export, outdated flags and file import
├── push.ts              `i18n-push` CLI (takes --project=<name>); logic in run-push.ts
├── pull.ts              `i18n-pull` CLI (takes --project=<name>); logic in run-pull.ts
└── __tests__/           Unit tests; run-push/run-pull run against a fake Tolgee
                         (fake-tolgee.ts), so the push's key deletion is pinned
```
