import type { Row, Tables } from './store.js';

/** A mutation that writes, and the one that called it. */
export type Author = { readonly name: string; readonly parent: Author | null; over: boolean };

type RowChange = { table: string; id: string; before: Row | null };
type Entry = { by: Author } & (RowChange | { aside: () => void });

const isWithin = (author: Author | null, ancestor: Author): boolean => author !== null && (author === ancestor || isWithin(author.parent, ancestor));
/** The mutation that has ended, of `author` and the ones that called it. */
const ended = (author: Author | null): Author | null => (author === null || author.over ? author : ended(author.parent));
/** Who can still take a write back: its author while that one runs, then its caller. */
const holder = (author: Author): Author => (author.over && author.parent ? holder(author.parent) : author);

/**
 * What the running mutations wrote, oldest first, so that one that throws takes
 * back its own writes and no others. An action or the test itself can write
 * beside it, and a file that an action stored stays. Such a write has no author.
 */
export class Journal {
  private entries: Entry[] = [];
  private author: Author | null = null;

  constructor(private readonly orderOf: (id: string) => number) {}

  /** Signs what `work` writes before its first `await`. In Convex nothing happens after a mutation has ended, so a write that comes then is refused. */
  as<T>(author: Author | null, work: () => T): T {
    const late = ended(author);
    if (late) throw new Error(`fakeConvex: ${late.name} has ended, and something it did not wait for still writes or schedules; await everything a mutation starts`);
    const outer = this.author;
    this.author = author;
    try {
      return work();
    } finally {
      this.author = outer;
    }
  }

  private add(entry: RowChange | { aside: () => void }): void {
    if (this.author) this.entries.push({ by: this.author, ...entry });
  }

  /** The row `id` was `before` until now; null: there was none. */
  changed(table: string, id: string, before: Row | null): void {
    this.add({ table, id, before });
  }

  /** What else to undo with the write that was just noted. */
  aside(undo: () => void): void {
    this.add({ aside: undo });
  }

  /** Refuses a second writer of a row. Convex would run one of the two again; here the first could not take back its write without the other's. */
  assertFree(id: string): void {
    const last = this.entries.filter((entry) => 'id' in entry && entry.id === id).at(-1);
    if (last && !isWithin(this.author, holder(last.by))) throw new Error(`fakeConvex: "${id}" was written by a mutation that is still running; wait for that one before you write it from outside`);
  }

  /** `tables` as they were before the running mutations wrote. */
  unwind(tables: Tables, entries: readonly Entry[] = this.entries): void {
    // The oldest entry about a row has what it was before all of them.
    const first = new Map<string, RowChange>();
    for (const entry of entries) if ('id' in entry && !first.has(entry.id)) first.set(entry.id, entry);
    for (const table of new Set([...first.values()].map((change) => change.table))) {
      const untouched = (tables.get(table) ?? []).filter((row) => !first.has(row._id));
      const before = [...first.values()].flatMap((change) => (change.table === table && change.before ? [change.before] : []));
      tables.set(table, [...untouched, ...before].sort((a, b) => this.orderOf(a._id) - this.orderOf(b._id)));
    }
  }

  /**
   * Ends a mutation. If it failed, this undoes in `tables` what it wrote, and the
   * mutations it called. If not, only what one of those wrote that still runs:
   * nobody waited for it.
   */
  end(author: Author, tables: Tables, failed: boolean): void {
    const isUndone = ({ by }: Entry) => isWithin(by, author) && (failed || holder(by) !== author);
    const undone = this.entries.filter(isUndone);
    this.entries = this.entries.filter((entry) => !isUndone(entry));
    this.unwind(tables, undone);
    for (const entry of undone.reverse()) if ('aside' in entry) entry.aside();
    author.over = true;
    if (!author.parent) this.entries = [];
  }
}
