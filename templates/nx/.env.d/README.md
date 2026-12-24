# `.env.d/` — Scoped local environment files

This directory holds the source-of-truth for local development credentials,
split by domain, so each value has one place and you can see what a tool needs.

## Files

| File | Loaded by | Contents |
|---|---|---|
| `app-frontend.env` | Aggregated into `.env.local` (Next.js / Vite auto-load) | Browser-exposed `NEXT_PUBLIC_*` and `VITE_*` vars |
| `app-runtime.env` | Aggregated into `.env.local` | Server-side runtime keys (an LLM provider's key, a backend's URL, …) |
| `tolgee.env` | Aggregated into `.env.local`, which direnv loads into your shell | `TOLGEE_*` for the translation sync scripts (`scripts/tolgee/`, apps with more than one language) |
| `mcp-<name>.env` | Aggregated into `.env.local`, which direnv loads into your shell | The key of one MCP server, under the name `.mcp.json` gives it, such as `${RESEND_API_KEY}` |

Create the files you need — everything matching `*.env` here is aggregated.
See `.env.local.example` at the repo root for the variables the app reads.

## How it flows

```
.env.d/*.env  ──aggregate──▶  .env.local  ──auto-load──▶  Next.js, Vite, server code
                                          └──direnv──▶  your shell, and the MCP servers started from it
```

- **Single source of truth** for each var: the file it lives in inside `.env.d/`.
- **`.env.local` is a build artifact.** Never edit it directly — regenerate via
  `npm run env:sync` (or `bash scripts/sync-env-local.sh`).
- **An MCP server's key is in your whole shell**, where other tools can read it:
  give it the narrowest scope the provider offers, and never a production key.

## Workflow

```bash
# 1. Edit the relevant scoped file
$EDITOR .env.d/app-runtime.env

# 2. Regenerate .env.local
npm run env:sync

# 3. Restart your dev server (Next.js / Vite reload env on restart)
```

## Adding a new variable

1. Decide which scoped file it belongs in. If unclear:
   - Browser-visible → `app-frontend.env`
   - Server-side app runtime → `app-runtime.env`
   - Used by a specific MCP only → `mcp-<name>.env`
2. Add the `KEY=value` line.
3. Run `npm run env:sync`.
4. For an MCP server's key, use the name `.mcp.json` reads it by, and start
   your assistant from a shell that direnv has loaded.

## What's gitignored

Everything in this directory **except `.gitignore` and `README.md`** — see the
local `.gitignore`. The root `.gitignore` also ignores `.env.local`.

## Rotation reminder

When rotating a secret: get the new value from the provider, update the scoped
file here, run `npm run env:sync`, and update any copy configured in your
deploy platform or GitHub Actions secrets — treat them as one logical
credential.
