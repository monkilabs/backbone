#!/usr/bin/env node
// Email catcher for the throwaway E2E backend (scripts/e2e-backend.sh).
//
// The backend's sendEmail posts here instead of to Resend (E2E_EMAIL_SINK_URL,
// packages/email/src/resend.ts). It accepts the same `POST /emails` body
// Resend does and keeps every message in memory, so the specs can read the
// sign-up and password codes:
//
//   GET /messages?to=<address>   the messages sent to that address, oldest first
//
// It listens on 127.0.0.1 only and lives as long as the job. Ported from
// tinybear's scripts/e2e-email-sink.mjs.
import { createServer } from 'node:http';

const port = Number(process.env.E2E_EMAIL_SINK_PORT ?? 3299);
const messages = [];

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  if (req.method === 'POST' && url.pathname === '/emails') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        const { to, subject, html } = JSON.parse(raw);
        const id = `e2e-${messages.length + 1}`;
        for (const address of [].concat(to)) {
          messages.push({ id, to: String(address).toLowerCase(), subject, html, receivedAt: Date.now() });
        }
        json(res, 200, { id });
      } catch {
        json(res, 400, { message: 'Expected a Resend-shaped JSON body' });
      }
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/messages') {
    const to = (url.searchParams.get('to') ?? '').toLowerCase();
    json(res, 200, messages.filter((m) => m.to === to));
    return;
  }
  json(res, 404, { message: 'Not found' });
}).listen(port, '127.0.0.1', () => {
  console.log(`E2E email sink on 127.0.0.1:${port}`);
});
