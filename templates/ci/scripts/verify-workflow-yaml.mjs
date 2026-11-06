#!/usr/bin/env node
/**
 * Fails when a workflow or composite action would break only at run time.
 *
 * GitHub validates `.github/actions/<name>/action.yml` when a job LOADS it, and
 * the deploy workflows never run for a `.github/**` change, so a broken
 * composite merges green and dies on the next real deploy. The failures this
 * was written for:
 *
 *   1. a duplicated `required:` key — GitHub refused to load the action, and
 *      the run died at its first job before running a step;
 *   2. an input declared by a composite but never wired into its step env —
 *      `set -u` killed the script on the first reference;
 *   3. a call site out of step with the action it calls.
 *
 * Three rules, all static, all cheap:
 *
 *   A. every workflow and action file parses as YAML with UNIQUE keys;
 *   B. every `uses: ./.github/actions/<name>` passes only declared inputs and
 *      passes every required input that has no default;
 *   C. every input a composite declares is referenced as `inputs.<name>`
 *      somewhere in that action — an unreferenced input is either dead or,
 *      as in (2), wiring the script relies on.
 *
 * B and C hold for reusable workflows too: a job's
 * `uses: ./.github/workflows/<file>` passes only the inputs and secrets the
 * called workflow's `on.workflow_call` declares, and every required one, and
 * the called workflow references each one it declares. A workflow called only
 * from a schedule is started by no pull request, so a broken call there would
 * otherwise surface as a red run at night.
 *
 * Run via `npm run verify:workflow-yaml` (CI runs it beside the other guards).
 * Pass a directory as the first argument to check another tree.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseDocument } from 'yaml';

const root = process.argv[2] ?? process.cwd();
const ROOTS = ['.github/workflows', '.github/actions'];

function yamlFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return yamlFiles(p);
    return e.name.endsWith('.yml') || e.name.endsWith('.yaml') ? [p] : [];
  });
}

const files = ROOTS.flatMap((r) => yamlFiles(join(root, r)));
const problems = [];
const docs = new Map();

// A. strict parse. `yaml` reports duplicate mapping keys as errors by default
// (uniqueKeys: true); anything in doc.errors is fatal for GitHub too.
for (const file of files) {
  const doc = parseDocument(readFileSync(file, 'utf8'), { uniqueKeys: true, prettyErrors: true });
  for (const err of doc.errors) {
    problems.push(`${relative(root, file)}: ${err.code} ${err.message.split('\n')[0]}`);
  }
  if (doc.errors.length === 0) docs.set(file, doc.toJS());
}

// Declared inputs or secrets: name -> { required, hasDefault }.
function declared(entries) {
  return new Map(
    Object.entries(entries ?? {}).map(([name, spec]) => [
      name,
      { required: spec?.required === true, hasDefault: spec != null && 'default' in spec },
    ]),
  );
}

// Composite actions: declared inputs, and which of them the action references.
const composites = new Map(); // name -> { file, inputs: Map<name, {required, hasDefault}> }
for (const [file, data] of docs) {
  const rel = relative(root, file);
  const m = rel.match(/^\.github\/actions\/([^/]+)\/action\.ya?ml$/);
  if (!m || !data?.runs) continue;
  const inputs = declared(data.inputs);
  composites.set(m[1], { file: rel, inputs });

  // C. every declared input is used. `inputs.<name>` is the only way a
  // composite can read one, so a name that never appears is not wired.
  const text = readFileSync(file, 'utf8');
  for (const name of inputs.keys()) {
    if (!new RegExp(`inputs\\.${name.replace(/[-.]/g, '\\$&')}\\b`).test(text)) {
      problems.push(`${rel}: input '${name}' is declared but never referenced as inputs.${name} — the step that needs it will not see it`);
    }
  }
}

// B. every call site passes the contract.
for (const [file, data] of docs) {
  const rel = relative(root, file);
  if (!rel.startsWith('.github/workflows/') || !data?.jobs) continue;
  for (const [jobName, job] of Object.entries(data.jobs)) {
    for (const step of job?.steps ?? []) {
      const uses = typeof step?.uses === 'string' ? step.uses : '';
      const m = uses.match(/^\.\/\.github\/actions\/([^/@]+)$/);
      if (!m) continue;
      const composite = composites.get(m[1]);
      const where = `${rel} job '${jobName}' step '${step.name ?? uses}'`;
      if (!composite) {
        problems.push(`${where}: uses ${uses} but no such composite parses`);
        continue;
      }
      const passed = new Set(Object.keys(step.with ?? {}));
      for (const key of passed) {
        if (!composite.inputs.has(key)) problems.push(`${where}: passes '${key}', which ${composite.file} does not declare`);
      }
      for (const [name, spec] of composite.inputs) {
        if (spec.required && !spec.hasDefault && !passed.has(name)) {
          problems.push(`${where}: does not pass required input '${name}' of ${composite.file}`);
        }
      }
    }
  }
}

// Reusable workflows: what `on.workflow_call` declares, and whether the
// workflow references it. `on` is a plain key under YAML 1.2, which `yaml`
// parses by default, so it is not read as the boolean `true`.
const callables = new Map(); // relative path -> { inputs, secrets }
for (const [file, data] of docs) {
  const rel = relative(root, file);
  if (!rel.startsWith('.github/workflows/')) continue;
  const on = data?.on;
  const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on ?? {});
  if (!triggers.includes('workflow_call')) continue;
  const call = (on && typeof on === 'object' && !Array.isArray(on) ? on.workflow_call : null) ?? {};
  const contract = { inputs: declared(call.inputs), secrets: declared(call.secrets) };
  callables.set(rel, contract);

  // C, for a workflow: `inputs.<name>` and `secrets.<name>` are the only ways
  // it can read what its caller passes.
  const text = readFileSync(file, 'utf8');
  for (const [kind, names] of [
    ['inputs', contract.inputs],
    ['secrets', contract.secrets],
  ]) {
    for (const name of names.keys()) {
      if (!new RegExp(`${kind}\\.${name.replace(/[-.]/g, '\\$&')}\\b`).test(text)) {
        problems.push(
          `${rel}: ${kind === 'inputs' ? 'input' : 'secret'} '${name}' is declared but never referenced as ${kind}.${name}`,
        );
      }
    }
  }
}

// B, for a workflow: every job that calls one passes its contract.
for (const [file, data] of docs) {
  const rel = relative(root, file);
  if (!rel.startsWith('.github/workflows/') || !data?.jobs) continue;
  for (const [jobName, job] of Object.entries(data.jobs)) {
    const uses = typeof job?.uses === 'string' ? job.uses : '';
    const m = uses.match(/^\.\/(\.github\/workflows\/[^@]+\.ya?ml)$/);
    if (!m) continue;
    const where = `${rel} job '${jobName}'`;
    const callee = callables.get(m[1]);
    if (!callee) {
      problems.push(
        `${where}: uses ${uses} but no such workflow parses with an on.workflow_call trigger`,
      );
      continue;
    }
    const passedInputs = new Set(Object.keys(job.with ?? {}));
    for (const key of passedInputs) {
      if (!callee.inputs.has(key))
        problems.push(`${where}: passes input '${key}', which ${m[1]} does not declare`);
    }
    for (const [name, spec] of callee.inputs) {
      if (spec.required && !spec.hasDefault && !passedInputs.has(name)) {
        problems.push(`${where}: does not pass required input '${name}' of ${m[1]}`);
      }
    }
    // `secrets: inherit` passes all of them, so there is nothing to check.
    if (job.secrets === 'inherit') continue;
    const passedSecrets = new Set(Object.keys(job.secrets ?? {}));
    for (const key of passedSecrets) {
      if (!callee.secrets.has(key))
        problems.push(`${where}: passes secret '${key}', which ${m[1]} does not declare`);
    }
    for (const [name, spec] of callee.secrets) {
      if (spec.required && !passedSecrets.has(name)) {
        problems.push(`${where}: does not pass required secret '${name}' of ${m[1]}`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`\n${problems.length} workflow YAML problem(s) that GitHub would only report at run time:\n`);
  for (const p of problems) console.error(`  ${p}`);
  console.error('');
  process.exit(1);
}
console.log(
  `[workflow-yaml] ${files.length} files parsed strictly, ${composites.size} composite(s) and ${callables.size} reusable workflow(s) checked against every call site.`,
);
