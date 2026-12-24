/** Words Mermaid's flowchart grammar reads as syntax where a node id stands. */
const RESERVED = new Set([
  'call',
  'class',
  'classDef',
  'click',
  'default',
  'end',
  'flowchart',
  'graph',
  'href',
  'linkStyle',
  'style',
  'subgraph',
]);

/** A node id for a name: a project may be called `shop.example`, a module `end`. */
export function mermaidId(name: string): string {
  const id = name.replace(/\W/g, '_');
  return RESERVED.has(id) ? `${id}_` : id;
}

/** Text for a quoted label, which Mermaid ends at the first double quote. */
export function mermaidText(text: string): string {
  return text.replace(/"/g, '#quot;');
}

/**
 * Orders names the same on every machine. `localeCompare` without a locale
 * takes the machine's own, and Czech, for one, puts "ch" after "h": the docs
 * would then differ between two people, and `--check` would fail for one.
 */
export function byName(a: string, b: string): number {
  return a.localeCompare(b, 'en');
}
