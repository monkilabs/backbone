/**
 * The route the deploy workflows' smoke check probes after every Dokku deploy
 * (the smoke-check action of monkilabs/.github): it fails the deploy unless
 * this answers a body with `"status":"ok"`. It reads nothing, so it answers
 * once the server does, whatever the backend's state; the check probes the
 * backend separately. It sits under /api, which src/proxy.ts keeps out of
 * locale routing, so it answers without a locale redirect.
 */
export function GET(): Response {
  return Response.json({ status: 'ok' });
}
