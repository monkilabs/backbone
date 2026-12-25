import type { Author } from './journal.js';
import type { Store } from './store.js';
import { show } from './values.js';

const STORAGE = '_storage';

type Metadata = { storageId: string; sha256: string; size: number; contentType: string | null };
/** A file as a test puts it there: with its content, or only what `_storage` says about it. */
export type Upload = Blob | { size: number; contentType?: string };

const isBlob = (value: unknown): value is Blob => typeof (value as Blob | null | undefined)?.arrayBuffer === 'function';

export type FileReader = {
  getUrl(id: string): Promise<string | null>;
  getMetadata(id: string): Promise<Metadata | null>;
};
export type FileWriter = FileReader & {
  generateUploadUrl(): Promise<string>;
  store(file: Blob): Promise<string>;
  get(id: string): Promise<Blob | null>;
  delete(id: string): Promise<void>;
};

/** `ctx.storage`. A file is a row of the system table `_storage`; its content is kept beside it. */
export class Files {
  private readonly contents = new Map<string, Blob>();
  private uploads = 0;

  constructor(private readonly store: Store) {}

  private row(id: string) {
    return this.store.tableOf(id) === STORAGE ? this.store.find(id) : undefined;
  }

  /** A file as the browser's POST to an upload URL leaves it. */
  upload(file: Upload): string {
    const contentType = isBlob(file) ? file.type : file.contentType;
    // Not the content's hash: reading a Blob waits on another thread, and a suite
    // on fake timers would then schedule its next timer too late. Each file gets a
    // hash of its own, so that a lookup by it finds no other file by accident.
    const sha256 = `fake-sha256-${++this.uploads}`;
    const id = this.store.insert(STORAGE, { sha256, size: file.size, ...(contentType ? { contentType } : {}) });
    if (isBlob(file)) this.contents.set(id, file);
    return id;
  }

  /**
   * One object for every context, so a suite that spies on
   * `t.actionContext().storage` sees what the app's functions do with it.
   */
  readonly storage: FileWriter = {
    getUrl: async (id) => (this.row(id) ? `https://storage.test/${id}` : null),
    getMetadata: async (id) => {
      const row = this.row(id);
      if (!row) return null;
      return { storageId: id, sha256: row['sha256'] as string, size: row['size'] as number, contentType: (row['contentType'] as string | undefined) ?? null };
    },
    generateUploadUrl: async () => `https://storage.test/upload?token=${++this.uploads}`,
    store: async (file) => {
      if (!isBlob(file)) throw new Error(`fakeConvex: storage.store() expects a Blob, got ${show(file)}`);
      return this.upload(file);
    },
    get: async (id) => {
      if (!this.row(id)) return null;
      const content = this.contents.get(id);
      if (!content) throw new Error(`fakeConvex: storage.get(${show(id)}): this file was put there without its content; use upload(new Blob([…]))`);
      return content;
    },
    delete: async (id) => {
      if (this.store.tableOf(id) !== STORAGE) throw new Error(`fakeConvex: storage.delete(${show(id)}): not an id of a file this backend stored`);
      this.store.remove(this.store.locate(id, 'storage.delete'));
    },
  };

  /** What a query gets of it. */
  reader(): FileReader {
    return { getUrl: this.storage.getUrl, getMetadata: this.storage.getMetadata };
  }

  /** What a mutation gets of it: a file it stores or deletes is a part of what it writes. */
  writer(author: Author | null): FileWriter {
    const signed = <T>(work: () => T): T => this.store.journal.as(author, work);
    return {
      ...this.storage,
      store: async (file) => signed(() => this.storage.store(file)),
      delete: async (id) => signed(() => this.storage.delete(id)),
    };
  }
}
