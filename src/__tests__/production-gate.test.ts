import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { forDeployBackend } from '../cli/generators/github-actions.js';
import { cleanUp, findStep, readTemplate, runStep, scratchDir, stepNames, type Step } from './workflow-step.js';

// Deploy Production's gate: production deploys only a commit Deploy Staging
// deployed, on a Convex backend never one older than a release whose Convex
// functions already deployed, and a bypass needs a written reason. These run
// the real step with a fake `gh` that answers like the Actions API, against a
// real git history, so the ancestry check runs as it does in the job.

const production = readTemplate('ci/workflows/deploy-production.yml');
const withoutConvex = forDeployBackend(production, 'supabase');
const GATE = 'Production gate';
const gate = findStep(production, GATE);

afterEach(cleanUp);

/** The text of one job, from its key to the next job's. */
function job(content: string, name: string): string {
  const lines = content.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start === -1) throw new Error(`no job ${name}`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][a-z0-9-]*:$/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/** A linear history older -> current -> newer, as the job's full clone has it. */
function history() {
  const dir = scratchDir('gate-repo-');
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' },
    });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  const commit = (name: string) => {
    writeFileSync(path.join(dir, name), name);
    git('add', name);
    git('commit', '-q', '-m', name);
    return git('rev-parse', 'HEAD');
  };
  return { dir, older: commit('older'), current: commit('current'), newer: commit('newer') };
}

const run = (sha: string, conclusion: string | null, status = 'completed') => ({
  head_sha: sha,
  status,
  conclusion,
  html_url: `https://github.com/acme/shop/actions/runs/${conclusion ?? status}-${sha.slice(0, 7)}`,
});
let nextRunId = 1000;
const release = (sha: string, tag: string, conclusion = 'success') => ({
  id: nextRunId++,
  head_sha: sha,
  head_branch: tag,
  status: 'completed',
  conclusion,
});
const runs = (list: unknown[]) => JSON.stringify({ total_count: list.length, workflow_runs: list });
const jobs = (...list: Array<[string, string | null]>) =>
  JSON.stringify({ total_count: list.length, jobs: list.map(([name, conclusion]) => ({ name, conclusion })) });

/**
 * Answers the endpoints the gate reads: staging runs, completed release runs,
 * and a run's jobs (from FAKE_JOBS/<run id>). An unset answer is a failed call.
 */
const FAKE_GH = [
  '#!/bin/sh',
  'echo "$*" >> "$FAKE_LOG"',
  '[ "$1" = api ] || exit 2',
  'case "$2" in',
  '  */actions/workflows/deploy.yml/runs\\?head_sha=*) body="$FAKE_STAGING" ;;',
  '  */actions/workflows/deploy-production.yml/runs\\?event=release\\&status=completed*) body="$FAKE_RELEASES" ;;',
  '  */actions/runs/*/jobs\\?filter=all*)',
  '    id="${2#*/actions/runs/}"; id="${id%%/*}"',
  '    body="$(cat "$FAKE_JOBS/$id" 2>/dev/null)" ;;',
  '  *) body="" ;;',
  'esac',
  '[ -n "$body" ] || { echo "gh: HTTP 403: Resource not accessible by integration" >&2; exit 1; }',
  'printf "%s" "$body"',
  '',
].join('\n');

function runGate({
  sha,
  dir,
  staging,
  releases = runs([]),
  runJobs = {},
  event = 'release',
  bypass = '',
  step = gate,
}: {
  sha: string;
  dir: string;
  staging?: string;
  releases?: string;
  runJobs?: Record<number, string>;
  event?: string;
  bypass?: string;
  step?: Step;
}) {
  const fakeJobs = path.join(scratchDir('gate-jobs-'), 'jobs');
  mkdirSync(fakeJobs);
  for (const [id, body] of Object.entries(runJobs)) writeFileSync(path.join(fakeJobs, id), body);
  const log = path.join(dir, '.gh-calls');
  const r = runStep(step, {
    cwd: dir,
    fakes: { gh: FAKE_GH },
    env: {
      GH_TOKEN: 'fake-token',
      REPO: 'acme/shop',
      SHA: sha,
      EVENT: event,
      ACTOR: 'owner',
      BYPASS_REASON: bypass,
      ...(step.env['CONVEX_JOB'] ? { CONVEX_JOB: step.env['CONVEX_JOB'] } : {}),
      FAKE_STAGING: staging ?? '',
      FAKE_RELEASES: releases,
      FAKE_JOBS: fakeJobs,
      FAKE_LOG: log,
    },
  });
  let calls = '';
  try {
    calls = readFileSync(log, 'utf8');
  } catch {
    // gh was never called
  }
  return { ...r, calls };
}

describe('where the gate sits', () => {
  it("reads the staging runs of the exact commit, with this run's own token", () => {
    expect(gate.env).toMatchObject({ GH_TOKEN: '${{ github.token }}', SHA: '${{ steps.deploy-ref.outputs.sha }}' });
    expect(job(production, 'prepare')).toContain('      actions: read');
  });

  it('looks for the Convex job by the name the workflow gives it', () => {
    expect(gate.env['CONVEX_JOB']).toBe('Deploy Convex');
    expect(job(production, 'deploy-convex')).toContain(`    name: ${gate.env['CONVEX_JOB']}\n`);
  });

  it('runs once the ref is known to be on main, before anything is built or deployed', () => {
    const names = stepNames(job(production, 'prepare'));
    expect(names.indexOf(GATE)).toBe(names.indexOf('Verify production deploy ref is on main history') + 1);
    // Every later job waits for `prepare`, so a refusal there stops the release.
    expect(job(production, 'build')).toContain('    needs: prepare\n');
    expect(job(production, 'deploy-convex')).toContain('    needs: [prepare, build]\n');
    expect(job(production, 'deploy')).toMatch(/needs:\n\s+- prepare\n\s+- build\n/);
  });

  it('gives every job a timeout, since the queue is never cancelled', () => {
    for (const name of ['prepare', 'build', 'deploy-convex', 'deploy']) {
      expect(job(production, name), name).toMatch(/\n {4}timeout-minutes: \d+\n/);
    }
  });
});

describe('a release of a commit staging deployed', () => {
  it('passes, and names the staging run and the release before it', () => {
    const h = history();
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([release(h.older, 'v1.0.0')]),
    });
    expect(r.code).toBe(0);
    expect(r.outputs).toEqual({
      staging_run: `https://github.com/acme/shop/actions/runs/success-${h.current.slice(0, 7)}`,
      previous_release: 'v1.0.0',
      gate: 'passed',
    });
    expect(r.summary).toContain('Production gate passed');
  });

  it('passes when an earlier run of the commit failed and a later one succeeded', () => {
    const h = history();
    const r = runGate({ ...h, sha: h.current, staging: runs([run(h.current, 'failure'), run(h.current, 'success')]) });
    expect(r.code).toBe(0);
    expect(r.outputs['gate']).toBe('passed');
  });

  it('passes a re-run of the release already deployed from this commit', () => {
    const h = history();
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([release(h.current, 'v1.1.0'), release(h.older, 'v1.0.0')]),
    });
    expect(r.code).toBe(0);
    expect(r.outputs['previous_release']).toBe('v1.0.0');
  });

  it('passes over a newer release that failed before its Convex job, and names only a successful one as the release before', () => {
    const h = history();
    const failedEarly = release(h.newer, 'v1.2.0', 'failure');
    const failedOlder = release(h.older, 'v1.0.1', 'failure');
    const notReached = jobs(['Prepare (once)', 'success'], ['Build + sign', 'failure'], ['Deploy Convex', 'skipped']);
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([failedEarly, failedOlder, release(h.older, 'v1.0.0')]),
      runJobs: { [failedEarly.id]: notReached, [failedOlder.id]: notReached },
    });
    expect(r.code).toBe(0);
    expect(r.outputs['previous_release']).toBe('v1.0.0');
  });

  // A tag cut on a commit off main: `prepare` refused it, the tag was then
  // deleted, and the commit is not in the clone. Its run must not block
  // every later release while it is among the newest 100.
  it('passes over a refused release whose commit git does not have, without asking git about it', () => {
    const h = history();
    const lost = release('e'.repeat(40), 'v1.1.9', 'failure');
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([lost, release(h.older, 'v1.0.0')]),
      runJobs: { [lost.id]: jobs(['Prepare (once)', 'failure'], ['Build + sign', 'skipped'], ['Deploy Convex', 'skipped']) },
    });
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('git merge-base exited');
    expect(r.calls).toContain(`actions/runs/${lost.id}/jobs?filter=all`);
    expect(r.outputs['previous_release']).toBe('v1.0.0');
  });
});

describe('refuses, failing closed', () => {
  it.each([
    ['only failed and cancelled staging runs', () => [run('SHA', 'failure'), run('SHA', 'cancelled')], 'failure https://'],
    ['a staging run still in progress', () => [run('SHA', null, 'in_progress')], 'in_progress https://'],
    ['no staging run at all (a path-filtered commit)', () => [], 'its runs: none'],
  ])('a commit with %s', (_label, list, listed) => {
    const h = history();
    const staging = runs(list().map((r) => ({ ...r, head_sha: h.current })));
    const r = runGate({ ...h, sha: h.current, staging });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`::error title=Production gate::Deploy Staging has no successful run for ${h.current}`);
    expect(r.out).toContain(listed);
    expect(r.outputs['gate']).toBeUndefined();
  });

  it('when the Actions API cannot be read', () => {
    const h = history();
    const r = runGate({ ...h, sha: h.current, staging: '', releases: '' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('Could not read the Deploy Staging runs');
    expect(r.out).toContain('Could not read the earlier Deploy Production runs');
  });

  it.each([
    ['an HTML error page', '<html>Bad gateway</html>'],
    ['JSON without a run list', '{"message":"Not Found"}'],
  ])('when the API answers %s instead of runs', (_label, body) => {
    const h = history();
    const r = runGate({ ...h, sha: h.current, staging: body, releases: body });
    expect(r.code).toBe(1);
    expect(r.out).toContain('Could not read the Deploy Staging runs');
    expect(r.out).toContain('Could not read the earlier Deploy Production runs');
  });

  it('a commit older than a release already deployed, which would roll Convex back', () => {
    const h = history();
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([release(h.newer, 'v1.2.0'), release(h.older, 'v1.0.0')]),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`Release v1.2.0 (${h.newer}) already pushed its Convex functions to production, and it contains ${h.current}`);
    expect(r.out).toContain('Roll Back Production Web');
  });

  // The newer release pushed its Convex functions, then something failed, and
  // the previous tag is re-dispatched. The push happens mid-job, so a Convex
  // job that ran counts however it ended.
  it.each([
    ['failed after its Convex job succeeded', 'failure', [['Deploy Convex', 'success'], ['Deploy production', 'failure']]],
    ['was cancelled after its Convex job succeeded', 'cancelled', [['Deploy Convex', 'success'], ['Deploy production', 'cancelled']]],
    ['ran Convex in an earlier attempt only', 'failure', [['Deploy Convex', 'success'], ['Deploy Convex', 'skipped'], ['Build + sign', 'failure']]],
    ['failed in its Convex job, after the push', 'failure', [['Deploy Convex', 'failure'], ['Deploy production', 'skipped']]],
    ['had its Convex job cancelled mid-push', 'cancelled', [['Deploy Convex', 'cancelled'], ['Deploy production', 'skipped']]],
    ['had its Convex job time out', 'failure', [['Deploy Convex', 'timed_out'], ['Deploy production', 'skipped']]],
  ] as Array<[string, string, Array<[string, string]>]>)('a commit older than a release that %s', (_label, conclusion, jobList) => {
    const h = history();
    const newer = release(h.newer, 'v1.2.0', conclusion);
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([newer, release(h.current, 'v1.1.0')]),
      runJobs: { [newer.id]: jobs(...jobList) },
      event: 'workflow_dispatch',
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      `Release v1.2.0 (${h.newer}) already pushed its Convex functions to production (its run's conclusion: ${conclusion}; its Deploy Convex job ran), and it contains ${h.current}`,
    );
    expect(r.calls).toContain(`actions/runs/${newer.id}/jobs?filter=all`);
  });

  it('when the jobs of a newer, unsuccessful release cannot be read', () => {
    const h = history();
    const newer = release(h.newer, 'v1.2.0', 'failure');
    const r = runGate({ ...h, sha: h.current, staging: runs([run(h.current, 'success')]), releases: runs([newer]) });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`Could not read the jobs of release v1.2.0's run ${newer.id}, so nothing shows its Convex functions were not pushed`);
  });

  // A successful run, or one whose Convex job ran, passed the main-history
  // check, so git must know its commit: an error there is real.
  it('when git cannot place the commit of a release that deployed, instead of reading it as older', () => {
    const h = history();
    const unknown = 'f'.repeat(40);
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([release(unknown, 'v9.0.0'), release(h.older, 'v1.0.0')]),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`Could not tell whether release v9.0.0 (${unknown}) contains ${h.current}: git merge-base exited`);
  });

  it('ignores a bypass on a release event: only a dispatch has inputs', () => {
    const h = history();
    const r = runGate({ ...h, sha: h.current, staging: runs([]), event: 'release', bypass: 'staging is down and this fixes payments' });
    expect(r.code).toBe(1);
    expect(r.out).not.toContain('bypassed');
  });
});

describe('the emergency bypass', () => {
  it('turns the refusals into warnings and records who and why', () => {
    const h = history();
    const r = runGate({
      ...h,
      sha: h.current,
      staging: runs([run(h.current, 'failure')]),
      releases: runs([release(h.newer, 'v1.2.0')]),
      event: 'workflow_dispatch',
      bypass: '  staging Convex is down;\n hotfix for checkout  ',
    });
    expect(r.code).toBe(0);
    expect(r.outputs['gate']).toBe('bypassed');
    expect(r.out).toContain('::warning title=Production gate bypassed::Deploy Staging has no successful run');
    expect(r.out).toContain('::warning title=Production gate bypassed::Release v1.2.0');
    expect(r.out).toContain('::warning title=Production gate bypassed::by owner: staging Convex is down; hotfix for checkout');
    expect(r.summary).toContain('Production gate BYPASSED');
    expect(r.summary).toContain('- By: @owner');
    expect(r.summary).toContain('- Reason: staging Convex is down; hotfix for checkout');
  });

  it.each([
    ['too short', 'urgent', 6],
    ['only whitespace, which the run name still reports as a request', '   \n  ', 0],
  ])('refuses a reason that is %s', (_label, bypass, length) => {
    const h = history();
    const r = runGate({ ...h, sha: h.current, staging: runs([run(h.current, 'success')]), event: 'workflow_dispatch', bypass });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`::error::bypass_reason has ${length} characters`);
    expect(r.outputs['gate']).toBeUndefined();
  });

  it('is a dispatch input, and the run name says it was asked for', () => {
    expect(production).toMatch(/\n {6}bypass_reason:\n(.*\n)*? {8}required: false\n {8}type: string\n/);
    expect(production).toContain("inputs.bypass_reason != '' && format(' (gate bypass requested by {0})', github.triggering_actor)");
    // A release run keeps its release's name.
    expect(production).toMatch(/\nrun-name: >-\n {2}\$\{\{ github\.event_name == 'release'\n {2}&& \(github\.event\.release\.name \|\| github\.event\.release\.tag_name\)/);
  });
});

// Without Convex, an older commit only rebuilds an older website, so the gate
// checks staging alone and never asks for the release runs.
describe('on a backend without Convex', () => {
  const plainGate = findStep(withoutConvex, GATE);

  it('keeps no Convex wording or check', () => {
    expect(plainGate.run).not.toMatch(/convex/i);
    expect(plainGate.env['CONVEX_JOB']).toBeUndefined();
    expect(withoutConvex).not.toContain('convex-deploy');
  });

  it('passes a commit staging deployed, even with a newer release out', () => {
    const h = history();
    const r = runGate({
      ...h,
      step: plainGate,
      sha: h.current,
      staging: runs([run(h.current, 'success')]),
      releases: runs([release(h.newer, 'v1.2.0')]),
    });
    expect(r.code).toBe(0);
    expect(r.outputs).toMatchObject({ gate: 'passed', previous_release: '' });
    expect(r.calls).not.toContain('deploy-production.yml');
    expect(r.summary).not.toContain('Release deployed before this one');
  });

  it('refuses a commit staging did not deploy', () => {
    const h = history();
    const r = runGate({ ...h, step: plainGate, sha: h.current, staging: runs([run(h.current, 'failure')]) });
    expect(r.code).toBe(1);
    expect(r.out).toContain('::error title=Production gate::Deploy Staging has no successful run');
  });
});

describe('the record a rollback starts from', () => {
  const RECORD = 'Record what production now runs';
  const record = findStep(production, RECORD);
  const env = {
    DIGEST: `sha256:${'a'.repeat(64)}`,
    IMAGE_REPO: 'ghcr.io/acme/shop',
    SHA: 'c'.repeat(40),
    IMAGE_TAG: 'v1.1.0',
    STAGING_RUN: 'https://github.com/acme/shop/actions/runs/1',
    PREVIOUS_RELEASE: 'v1.0.0',
    GATE: 'passed',
  };

  it('names the digest that went live and the release before it', () => {
    const r = runStep(record, { env });
    expect(r.code).toBe(0);
    expect(r.summary).toContain(`ghcr.io/acme/shop@sha256:${'a'.repeat(64)}`);
    expect(r.summary).toContain(`Roll Back Production Web** with image \`sha256:${'a'.repeat(64)}\``);
    expect(r.summary).toContain('with image `v1.0.0`');
    expect(r.summary).toContain('To undo a Convex change, revert it on main');
    expect(r.out).toContain('::notice title=Production now runs::');
  });

  it('says nothing of Convex on a backend without it', () => {
    const r = runStep(findStep(withoutConvex, RECORD), { env: { ...env, PREVIOUS_RELEASE: '' } });
    expect(r.code).toBe(0);
    expect(r.summary).not.toMatch(/convex/i);
    expect(r.summary).not.toContain('ran before this one');
  });

  it('is written after the flip and before the smoke check', () => {
    const names = stepNames(job(production, 'deploy'));
    expect(names.indexOf(RECORD)).toBe(names.indexOf('Deploy to Dokku') + 1);
    expect(names.indexOf(RECORD)).toBeLessThan(names.indexOf('Smoke check'));
  });
});
