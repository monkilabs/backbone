/**
 * The three documents about a Convex backend: its tables, its functions, and
 * which module calls which. All three read the source as text, so they need no
 * generated code and no deployment.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { byName, mermaidId } from './mermaid.js';

// ─── Tables ─────────────────────────────────────────────────────────────────

interface Field {
  name: string;
  type: string;
  /** The table a `v.id()` points to. */
  references: string | null;
}

/** The inside of the first balanced { ... } at or after `from`. */
function braceBlock(source: string, from: number): string {
  let depth = 0;
  let start = -1;
  for (let i = from; i < source.length; i++) {
    if (source[i] === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  return '';
}

/** A validator as one word, which is all a Mermaid attribute type may be. */
function typeOf(validator: string): string {
  const text = validator.trim();
  if (text.startsWith('v.optional(')) return `${typeOf(text.slice('v.optional('.length, -1))}_opt`;
  const id = /^v\.id\('(\w+)'\)/.exec(text);
  if (id) return `id_${id[1]}`;
  if (text.startsWith('v.string()')) return 'string';
  if (text.startsWith('v.number()')) return 'number';
  if (text.startsWith('v.boolean()')) return 'boolean';
  if (text.startsWith('v.any()')) return 'any';
  if (text.startsWith('v.array(')) return 'array';
  if (text.startsWith('v.union(')) return 'union';
  if (text.startsWith('v.object(')) return 'object';
  if (text.startsWith('v.literal(')) return 'literal';
  return 'unknown';
}

function fieldsOf(body: string): Field[] {
  const fields = new Map<string, Field>();
  for (const line of body.split('\n')) {
    const match = /^\s*(\w+)\s*:\s*(v\.[a-zA-Z]+\(.*)/.exec(line);
    if (!match) continue;
    const [, name, rest] = match as unknown as [string, string, string];
    if (fields.has(name)) continue;
    const validator = rest.replace(/,\s*$/, '').trim();
    fields.set(name, { name, type: typeOf(validator), references: /v\.id\('(\w+)'\)/.exec(validator)?.[1] ?? null });
  }
  // A reference whose validator starts on the line after the field's name.
  for (const match of body.matchAll(/(\w+)\s*:\s*(?:v\.optional\()?\s*v\.id\('(\w+)'\)/g)) {
    const [, name, table] = match as unknown as [string, string, string];
    if (!fields.has(name)) fields.set(name, { name, type: `id_${table}`, references: table });
  }
  return [...fields.values()];
}

export function entityRelationships(convexDir: string): string {
  const schema = path.join(convexDir, 'schema.ts');
  if (!existsSync(schema)) return 'erDiagram\n  %% schema.ts not found';

  const source = readFileSync(schema, 'utf8');
  const tables = new Map<string, Field[]>();
  for (const match of source.matchAll(/(\w+)\s*:\s*defineTable\(/g)) {
    tables.set(match[1]!, fieldsOf(braceBlock(source, match.index + match[0].length)));
  }

  const lines = ['erDiagram'];
  if (source.includes('authTables')) {
    lines.push('  %% Auth tables (sessions, verificationTokens, etc.) are spread from authTables and not shown here');
  }
  lines.push('');
  for (const [table, fields] of tables) {
    lines.push(`  ${table.toUpperCase()} {`);
    for (const { type, name } of fields) lines.push(`    ${type} ${name}`);
    lines.push('  }');
  }
  lines.push('');
  for (const [table, fields] of tables) {
    for (const { name, references } of fields) {
      if (references && tables.has(references)) lines.push(`  ${references.toUpperCase()} ||--o{ ${table.toUpperCase()} : "${name}"`);
    }
  }
  return lines.join('\n');
}

// ─── Modules ────────────────────────────────────────────────────────────────

interface ConvexModule {
  /** The path Convex names it by, without the extension: `billing`, `admin/users`. */
  name: string;
  source: string;
}

const NOT_DEPLOYED = /^(_generated|node_modules|__tests__|__mocks__|tests?)$/;

/** Every module of the backend, by name. */
export function convexModules(convexDir: string): ConvexModule[] {
  const modules: ConvexModule[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!NOT_DEPLOYED.test(entry.name)) walk(file, `${prefix}${entry.name}/`);
      } else if (/\.[jt]sx?$/.test(entry.name) && !/\.(test|spec|d)\.[jt]sx?$/.test(entry.name)) {
        modules.push({ name: prefix + entry.name.replace(/\.[jt]sx?$/, ''), source: readFileSync(file, 'utf8') });
      }
    }
  };
  walk(convexDir, '');
  return modules.sort((a, b) => byName(a.name, b.name));
}

const KINDS: Record<string, string> = {
  query: 'Q',
  internalQuery: 'iQ',
  mutation: 'M',
  internalMutation: 'iM',
  action: 'A',
  internalAction: 'iA',
  httpAction: 'HTTP',
};

export function functionMap(modules: readonly ConvexModule[]): string {
  const exported = new RegExp(`export\\s+const\\s+(\\w+)\\s*=\\s*(${Object.keys(KINDS).join('|')})\\s*[({]`, 'g');
  const lines = ['graph LR', ''];
  for (const { name, source } of modules) {
    const functions = [...source.matchAll(exported)];
    if (functions.length === 0) continue;
    const id = mermaidId(name);
    lines.push(`  subgraph ${id}["${name}"]`);
    for (const [, fn, kind] of functions) lines.push(`    ${id}_${fn}["${fn} [${KINDS[kind!]}]"]`);
    lines.push('  end', '');
  }
  return lines.length === 2 ? 'graph LR\n  %% No Convex functions found' : lines.join('\n');
}

/** Where a module names a function to run it: `internal.<module>.<function>`, with a folder's name between dots too. */
const CALLS = [
  /ctx\.run(?:Query|Mutation|Action)\s*\(\s*(?:internal|api)\.((?:\w+\.)+)\w+/g,
  /ctx\.scheduler\.run(?:After|At)\s*\([^,]+,\s*internal\.((?:\w+\.)+)\w+/g,
];

export function callGraph(modules: readonly ConvexModule[]): string {
  const known = new Set(modules.map(({ name }) => name));
  const edges: Array<[from: string, to: string]> = [];
  for (const { name, source } of modules) {
    const called = new Set(CALLS.flatMap((call) => [...source.matchAll(call)].map((match) => match[1]!.slice(0, -1).replaceAll('.', '/'))));
    called.delete(name);
    for (const target of [...called].sort()) if (known.has(target)) edges.push([name, target]);
  }
  if (edges.length === 0) return 'graph TD\n  %% No cross-module calls detected';

  const lines = ['graph TD', ''];
  const renamed = [...new Set(edges.flat())].filter((name) => mermaidId(name) !== name).sort();
  for (const name of renamed) lines.push(`  ${mermaidId(name)}["${name}"]`);
  for (const [from, to] of edges) lines.push(`  ${mermaidId(from)} --> ${mermaidId(to)}`);
  return lines.join('\n');
}
