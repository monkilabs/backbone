#!/usr/bin/env bash
# A throwaway Convex backend for the E2E job.
#
# It starts a local deployment that needs no Convex account, inside the job,
# gives it what sign-in needs, catches its email, seeds one verified user,
# and exports what the later steps read:
#
#   E2E_CONVEX_URL        the backend the web app is built and served against
#   E2E_SEEDED_EMAIL      a verified user's email (role `user`)
#   E2E_SEEDED_PASSWORD   its password, random per run, masked in the log
#   E2E_EMAIL_SINK_URL    the email catcher the backend sends to; specs read codes from it
#
# Nothing leaves the runner: no deployment, no stored secret, and the backend
# (with its data) is gone when the job ends. The specs that need it skip
# without these variables (apps/web-e2e/src/auth/session.spec.ts).
#
# Usage: bash scripts/e2e-backend.sh   (E2E_BACKEND_PORT overrides 3210)
# Locally, run it in a fresh checkout or worktree: it refuses one that already
# has a Convex deployment set up (`npm run db:setup` is the local one).
set -euo pipefail
cd "$(dirname "$0")/.."

# `convex dev` records its deployment in .env.local and keeps a local
# deployment's state in .convex/local/. In a developer's checkout those belong
# to their own deployment, which this would take over.
for own in .env.local .convex/local; do
  if [ -e "$own" ]; then
    echo "::error::$own exists: this would take over the Convex deployment it belongs to. Run it in a fresh checkout or worktree." >&2
    exit 1
  fi
done

port="${E2E_BACKEND_PORT:-3210}"
site_port="$((port + 1))"
tmp="${RUNNER_TEMP:-$(mktemp -d)}"
log="$tmp/e2e-convex.log"
out="${GITHUB_ENV:-$tmp/e2e.env}"

# Never inherit a deployment from the environment: every call below must reach
# the throwaway backend and nothing else.
no_inherited_deployment=(-u CONVEX_DEPLOYMENT -u CONVEX_URL -u CONVEX_SELF_HOSTED_URL -u CONVEX_SELF_HOSTED_ADMIN_KEY
  -u CONVEX_DEPLOY_KEY -u NEXT_PUBLIC_CONVEX_URL -u NEXT_PUBLIC_CONVEX_SITE_URL)
cx() { env "${no_inherited_deployment[@]}" npx convex "$@"; }

# The local backend refuses any TZ but UTC: it panics with "TZ is set, but
# Convex requires UTC", and `convex dev` reports only that the backend did not
# start within 30 seconds. A laptop shell often exports one.
unset TZ

# A failed DOWNLOAD is retried; any other failure is not. On a fresh runner
# `convex dev` downloads the local backend and the dashboard from GitHub's
# release storage, and for any non-200 answer it prints "File not found at
# <url>", even when the file exists; the version comes from
# version.convex.dev. A connection reset prints "fetch failed" before any
# "Downloading" line, and a stalled download prints nothing, so the retry also
# goes by what the attempt left in the CLI's download cache: the backend
# binary first, then the dashboard, whose config.json names the version and is
# written last. Until both are there, the attempt ended during a download.
download_failed='File not found at https://github\.com/|Failed to fetch latest backend version|version\.convex\.dev returned 5[0-9][0-9]'
convex_cache="$HOME/.cache/convex"
downloads_done() {
  local config="$convex_cache/dashboard/config.json" version
  [ -f "$config" ] || return 1
  version="$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version ?? ""))' "$config" 2>/dev/null)" || return 1
  [ -n "$version" ] && [ -x "$convex_cache/binaries/$version/convex-local-backend" ]
}
# The backend a failed attempt started can outlive it: `convex dev` starts the
# backend before it downloads the dashboard, and exits without stopping it when
# that download dies. Every later attempt then fails on "A local backend is
# still running on port <port>". It is found by its port and by this
# checkout's deployment state in its arguments, so a backend that another
# checkout runs on the same port is never touched.
repo="$(pwd -P)"
stop_leftover_backend() {
  local pids=""
  for _ in $(seq 1 10); do
    pids="$(ps -A -ww -o pid= -o args= | grep -F -- "--local-storage $repo/.convex/" | grep -F -- "--port $port " | awk '{print $1}' || true)"
    [ -n "$pids" ] || return 0
    # Unquoted on purpose: one pid per word.
    kill $pids 2>/dev/null || true
    sleep 1
  done
  kill -9 $pids 2>/dev/null || true
}
attempts="${E2E_BACKEND_ATTEMPTS:-3}"
for attempt in $(seq 1 "$attempts"); do
  # `convex dev` owns the local backend process, so it keeps running (in the
  # background, for the rest of the job) rather than using --once.
  # The log is emptied here first: the redirect below runs in the background
  # process, so the first read could come before the file exists, or still find
  # the last attempt's error in it.
  : >"$log"
  nohup env "${no_inherited_deployment[@]}" CONVEX_AGENT_MODE=anonymous \
    npx convex dev --local-cloud-port "$port" --local-site-port "$site_port" --typecheck disable --tail-logs disable \
    >"$log" 2>&1 &
  dev_pid=$!

  for _ in $(seq 1 240); do
    grep -q 'Convex functions ready' "$log" && break
    # A bundling error leaves `convex dev` waiting for a fix; don't wait with it.
    if grep -qE '✖|✘|\[ERROR\]' "$log"; then break; fi
    # Nor for a `convex dev` that has exited.
    kill -0 "$dev_pid" 2>/dev/null || break
    sleep 1
  done
  grep -q 'Convex functions ready' "$log" && break
  if [ "$attempt" -lt "$attempts" ] && { ! downloads_done || grep -qE "$download_failed" "$log"; }; then
    pause=$((attempt * ${E2E_BACKEND_RETRY_SECS:-20}))
    reason="$(grep -E "$download_failed|✖|✘|Error" "$log" | head -1 || true)"
    echo "::warning::Convex backend download failed (attempt $attempt of $attempts); retrying in ${pause}s: ${reason:-no error printed, the download did not finish}"
    kill "$dev_pid" 2>/dev/null || true
    wait "$dev_pid" 2>/dev/null || true
    stop_leftover_backend
    sleep "$pause"
    continue
  fi
  break
done
if ! grep -q 'Convex functions ready' "$log"; then
  echo "::error::The throwaway Convex backend did not start"
  cat "$log"
  exit 1
fi

# Session-signing keys for this backend only, made as `npm run db:setup` makes
# them. Written to a private temp dir and passed to `convex env set` through
# stdin, never on a command line and never echoed.
keys="$(mktemp -d)"
trap 'rm -rf "$keys"' EXIT
chmod 700 "$keys"
node --input-type=module -e "
import { signingKeys } from './scripts/db-setup.mjs';
import { writeFileSync } from 'node:fs';
const keys = signingKeys();
writeFileSync(process.argv[1] + '/private', keys.JWT_PRIVATE_KEY);
writeFileSync(process.argv[1] + '/jwks', keys.JWKS);
" "$keys"
cx env set JWT_PRIVATE_KEY <"$keys/private" >/dev/null
cx env set JWKS <"$keys/jwks" >/dev/null
# Convex Auth refuses to send a code without it; the specs serve the app here.
cx env set SITE_URL "http://localhost:4200" >/dev/null
# Lets seed:user run, and the email catcher below take the mail (convex/seed.ts,
# packages/email/src/resend.ts): both also require this local deployment.
cx env set SEED_ALLOWED true >/dev/null

# Email goes to a local catcher instead of Resend, so the specs can read the
# codes. The key is a placeholder the senders need to try at all.
sink_port="${E2E_EMAIL_SINK_PORT:-3299}"
sink_url="http://127.0.0.1:$sink_port"
nohup env E2E_EMAIL_SINK_PORT="$sink_port" node scripts/e2e-email-sink.mjs >"$tmp/e2e-email-sink.log" 2>&1 &
for _ in $(seq 1 20); do
  curl -sf "$sink_url/messages?to=probe" >/dev/null && break
  sleep 0.5
done
if ! curl -sf "$sink_url/messages?to=probe" >/dev/null; then
  echo "::error::The E2E email catcher did not start"
  cat "$tmp/e2e-email-sink.log"
  exit 1
fi
cx env set E2E_EMAIL_SINK_URL "$sink_url" >/dev/null
cx env set AUTH_RESEND_KEY e2e-email-sink >/dev/null

run="${GITHUB_RUN_ID:-local}"
email="e2e-user-$run@example.com"
password="$(openssl rand -hex 16)"
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$password"; fi
cx run seed:user "{\"email\":\"$email\",\"password\":\"$password\",\"role\":\"user\"}" >/dev/null

{
  echo "E2E_CONVEX_URL=http://127.0.0.1:$port"
  echo "E2E_SEEDED_EMAIL=$email"
  echo "E2E_SEEDED_PASSWORD=$password"
  echo "E2E_EMAIL_SINK_URL=$sink_url"
} >>"$out"
echo "The throwaway Convex backend is up at http://127.0.0.1:$port, with $email."
