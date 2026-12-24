#!/usr/bin/env node
/**
 * Fails CI on a high or critical advisory in a production dependency, unless
 * npm-audit-allowlist.json accepts it for a reason someone reviewed.
 *
 * Without it, nothing in CI looks at advisories at all: a vulnerable runtime
 * dependency merges and deploys green, and the only signal is a Dependabot
 * alert somebody has to read. GitHub's dependency review and CodeQL would do
 * more, but on a private repository both need GitHub Advanced Security.
 *
 * The allowlist exists because some advisories cannot reach a user (a
 * build-time parser fed only the project's own files) and some wait on an
 * update that is already on its way. Each entry carries the advisory id, the
 * reason and a review-by date at most MAX_REVIEW_DAYS ahead. Once the date passes, this
 * fails until someone looks again: an allowlist nobody re-reads is how an
 * accepted risk quietly becomes a permanent one. An entry npm audit no longer
 * reports only warns, so the pull request that fixes an advisory, and every
 * one after it, stays green until the entry is removed.
 *
 * Moderate and low advisories are reported but never fail (--audit-level=high).
 *
 * Usage, from the directory that holds package-lock.json and the allowlist:
 *   verify-npm-audit                runs npm audit itself (CI)
 *   verify-npm-audit --report <f>   reads `npm audit --json` output from a file
 *     [--allowlist <file>] [--today YYYY-MM-DD]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const AUDIT_ARGS = ['audit', '--omit=dev', '--audit-level=high', '--json'];
const BLOCKING = new Set(['high', 'critical']);
const MAX_REVIEW_DAYS = 92;
const DAY_MS = 24 * 60 * 60 * 1000;
const ADVISORY_ID = /^(GHSA(-[0-9a-z]{4}){3}|\d+)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};

const errors = [];
const warnings = [];

/** A YYYY-MM-DD string as UTC midnight, or null when it is not a real date. */
function utcDay(text) {
  if (typeof text !== 'string' || !ISO_DATE.test(text)) return null;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === text ? ms : null;
}

const today = argValue('--today') ?? new Date().toISOString().slice(0, 10);
const todayMs = utcDay(today);
if (todayMs === null) {
  console.error(`::error::--today ${today} is not a YYYY-MM-DD date.`);
  process.exit(1);
}

// ─── The allowlist ──────────────────────────────────────────────────────────

const allowlistPath = argValue('--allowlist') ?? 'npm-audit-allowlist.json';

/** Accepted advisory ids, each with its entry. Invalid entries accept nothing. */
function readAllowlist() {
  const accepted = new Map();
  let raw;
  try {
    raw = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  } catch (error) {
    errors.push(`${allowlistPath} could not be read as JSON: ${error.message}`);
    return accepted;
  }
  if (!Array.isArray(raw?.advisories)) {
    errors.push(`${allowlistPath}: \`advisories\` must be a list.`);
    return accepted;
  }
  const seen = new Set();
  for (const [index, entry] of raw.advisories.entries()) {
    const where = `${allowlistPath} advisories[${index}]`;
    const id = entry?.id;
    if (typeof id !== 'string' || !ADVISORY_ID.test(id)) {
      errors.push(`${where}: \`id\` must be the advisory's GHSA id (GHSA-xxxx-xxxx-xxxx), as npm audit reports it.`);
      continue;
    }
    if (seen.has(id)) {
      errors.push(`${where}: ${id} is listed twice.`);
      continue;
    }
    seen.add(id);
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
      errors.push(`${where} (${id}): \`reason\` must say why it is accepted.`);
      continue;
    }
    const reviewMs = utcDay(entry.reviewBy);
    if (reviewMs === null) {
      errors.push(`${where} (${id}): \`reviewBy\` must be a YYYY-MM-DD date.`);
      continue;
    }
    if (reviewMs < todayMs) {
      errors.push(
        `${id}: its review-by date, ${entry.reviewBy}, has passed. Look at it again: fix it, remove it, or renew it with a new date and the reason it still holds.`,
      );
      continue;
    }
    if (reviewMs > todayMs + MAX_REVIEW_DAYS * DAY_MS) {
      errors.push(`${id}: \`reviewBy\` ${entry.reviewBy} is more than ${MAX_REVIEW_DAYS} days ahead; accept it for one review period at a time.`);
      continue;
    }
    accepted.set(id, entry);
  }
  return accepted;
}

// ─── The audit ──────────────────────────────────────────────────────────────

function readReport() {
  const reportPath = argValue('--report');
  let text;
  if (reportPath) {
    text = readFileSync(reportPath, 'utf8');
  } else {
    console.log(`$ npm ${AUDIT_ARGS.join(' ')}`);
    // npm audit exits 1 whenever it finds an advisory at the audit level, so
    // its status says nothing here; the JSON does.
    const run = spawnSync('npm', AUDIT_ARGS, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.error) {
      console.error(`::error::npm audit could not run: ${run.error.message}`);
      process.exit(1);
    }
    text = run.stdout;
    if (run.stderr.trim()) console.error(run.stderr.trim());
  }
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    console.error('::error::npm audit did not print a JSON report, so nothing was checked.');
    process.exit(1);
  }
  if (report?.error) {
    // npm 11 puts an unreachable registry's reason in a top-level `message`
    // and leaves `error.summary` empty, so an empty summary must not win.
    const reason = report.error.summary || report.message || report.error.code || 'unknown error';
    console.error(`::error::npm audit failed, so nothing was checked: ${reason}`);
    process.exit(1);
  }
  if (typeof report?.vulnerabilities !== 'object' || report.vulnerabilities === null) {
    console.error('::error::npm audit printed no `vulnerabilities`, so nothing was checked.');
    process.exit(1);
  }
  return report;
}

/** Each advisory once, with every package it was reported in. */
function advisoriesOf(report) {
  const advisories = new Map();
  for (const [name, vulnerability] of Object.entries(report.vulnerabilities)) {
    // `via` lists the advisories against this package as objects, and the
    // packages it inherits them from as plain names; only the objects count.
    for (const via of vulnerability?.via ?? []) {
      if (typeof via !== 'object' || via === null) continue;
      const id = /GHSA(-[0-9a-z]{4}){3}/i.exec(via.url ?? '')?.[0] ?? String(via.source);
      const advisory = advisories.get(id) ?? { id, severity: via.severity, title: via.title, url: via.url, packages: new Set() };
      advisory.packages.add(via.name ?? name);
      advisories.set(id, advisory);
    }
  }
  return [...advisories.values()];
}

const accepted = readAllowlist();
const advisories = advisoriesOf(readReport());
const gated = advisories.filter((advisory) => BLOCKING.has(advisory.severity));
const describe = (advisory) => `${advisory.id} ${advisory.severity} in ${[...advisory.packages].join(', ')}: ${advisory.title}`;

console.log(
  `${advisories.length} advisor${advisories.length === 1 ? 'y' : 'ies'} in production dependencies, ${gated.length} high or critical.`,
);
const blocking = [];
for (const advisory of gated) {
  const entry = accepted.get(advisory.id);
  if (entry) {
    console.log(`  accepted until ${entry.reviewBy}: ${describe(advisory)}`);
  } else {
    blocking.push(advisory);
  }
}
for (const advisory of advisories.filter((candidate) => !BLOCKING.has(candidate.severity))) {
  console.log(`  not gated: ${describe(advisory)}`);
}

const gatedIds = new Set(gated.map((advisory) => advisory.id));
for (const id of accepted.keys()) {
  if (!gatedIds.has(id)) warnings.push(`${id} is in ${allowlistPath}, but npm audit no longer reports it as high or critical: remove the entry.`);
}

for (const warning of warnings) console.log(`::warning::${warning}`);
for (const error of errors) console.error(`::error::${error}`);
for (const advisory of blocking) console.error(`::error title=${advisory.id}::${describe(advisory)} (${advisory.url})`);

if (blocking.length > 0) {
  console.error(
    [
      '',
      `${blocking.length} high or critical advisor${blocking.length === 1 ? 'y' : 'ies'} in production dependencies.`,
      'Update the package (npm audit fix, or merge the Dependabot pull request). If it cannot reach a user,',
      `add it to ${allowlistPath} with the reason and a reviewBy date at most ${MAX_REVIEW_DAYS} days ahead, for review.`,
    ].join('\n'),
  );
}
process.exit(blocking.length > 0 || errors.length > 0 ? 1 : 0);
