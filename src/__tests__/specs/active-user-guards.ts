import { runInNewContext } from 'node:vm';
import type { SignedInFunctions, StoredAs } from '../../specs/active-user/contract.cjs';

interface Account {
  name: string;
  blocked: boolean;
  deletionBegun: boolean;
}

interface Row {
  owner: string;
  text: string;
}

class AppError extends Error {
  override name = 'AppError';
  constructor(readonly code: string) {
    super(code);
  }
}

const NAMES = ['profile.read', 'notes.list', 'notes.add', 'visits.record', 'export.start'] as const;
type Name = (typeof NAMES)[number];

/** A correct app. The wrong ones below each replace one of its small steps. */
export class MemoryApp implements SignedInFunctions {
  readonly names: readonly string[] = NAMES;
  protected readonly accounts = new Map<string, Account>();
  protected rows: Row[] = [];
  protected jobs: string[] = [];
  private added = 0;

  async addAccount(storedAs: StoredAs): Promise<string> {
    this.added += 1;
    const person = `person-${this.added}`;
    this.accounts.set(person, { name: `Name ${this.added}`, blocked: storedAs === 'blocked', deletionBegun: storedAs === 'being deleted' });
    this.rows.push({ owner: person, text: 'First note' });
    return person;
  }

  async call(name: string, person: string): Promise<unknown> {
    return this.answer(name as Name, person);
  }

  async callSignedOut(name: string, _person: string): Promise<unknown> {
    return this.answer(name as Name, null);
  }

  async block(person: string): Promise<void> {
    this.change(person, { blocked: true });
  }

  async unblock(person: string): Promise<void> {
    this.change(person, { blocked: false });
  }

  async beginDeletion(person: string): Promise<void> {
    this.change(person, { deletionBegun: true });
  }

  async finishDeletion(person: string): Promise<void> {
    this.accounts.delete(person);
    this.rows = this.rows.filter(({ owner }) => owner !== person);
    this.jobs = this.jobs.filter((job) => job !== `export for ${person}`);
  }

  async stored(): Promise<unknown> {
    return { accounts: [...this.accounts], rows: this.rows, jobs: this.jobs };
  }

  /** `token` is the person whose session token the call carries, or null. */
  protected answer(name: Name, token: string | null): unknown {
    if (token === null || !this.mayCall(name, token)) return this.refuse(name, token);
    return this.serve(name, token);
  }

  protected mayCall(_name: Name, person: string): boolean {
    return this.isActive(this.accounts.get(person));
  }

  protected isActive(account: Account | undefined): boolean {
    return account !== undefined && !account.blocked && !account.deletionBegun;
  }

  /** The app's own mix: one function answers nothing, one an empty list, one says nothing at all, and the rest fail. */
  protected refuse(name: Name, _token: string | null): unknown {
    if (name === 'profile.read') return null;
    if (name === 'notes.list') return [];
    if (name === 'visits.record') return undefined;
    throw new AppError('NotSignedIn');
  }

  protected serve(name: Name, person: string): unknown {
    switch (name) {
      case 'profile.read':
        return { name: this.accounts.get(person)?.name };
      case 'notes.list':
        return this.rows.filter(({ owner }) => owner === person).map(({ text }) => text);
      case 'notes.add':
        this.rows.push({ owner: person, text: 'Another note' });
        return 'added';
      case 'visits.record':
        this.rows.push({ owner: person, text: 'A visit' });
        return undefined;
      case 'export.start':
        if (this.jobs.includes(`export for ${person}`)) throw new AppError('AlreadyRunning');
        this.jobs.push(`export for ${person}`);
        return 'started';
    }
  }

  protected change(person: string, fields: Partial<Account>): void {
    const account = this.accounts.get(person);
    if (!account) throw new AppError('NoSuchAccount');
    Object.assign(account, fields);
  }
}

type Make = new () => SignedInFunctions;

/** What an adapter under Jest can hand over: objects and errors whose prototypes are not the ones the cases see. */
const inAnotherRealm = runInNewContext('({ parse: (text) => JSON.parse(text), error: (text) => new Error(text) })') as {
  parse(text: string): unknown;
  error(text: string): Error;
};

/** Different from the app above in ways the spec leaves open: these must pass. */
export const permitted: Record<string, Make> = {
  'its answers, rows and errors come from another JavaScript realm for one of the two calls': class extends MemoryApp {
    override async call(name: string, person: string) {
      try {
        const answer = await super.call(name, person);
        return answer === undefined ? undefined : inAnotherRealm.parse(JSON.stringify(answer));
      } catch (error) {
        const { name: errorName, message, code } = error as AppError;
        throw Object.assign(inAnotherRealm.error(message), { name: errorName, code });
      }
    }
    override async stored() {
      return inAnotherRealm.parse(JSON.stringify(await super.stored()));
    }
  },
  'every function fails without a session': class extends MemoryApp {
    protected override refuse(): never {
      throw new AppError('NotSignedIn');
    }
  },
  'no function fails without a session: the error is part of the answer': class extends MemoryApp {
    protected override refuse() {
      return { data: null, error: new AppError('NotSignedIn') };
    }
  },
  'fails synchronously, before it returns a promise': class extends MemoryApp {
    override call(name: string, person: string): Promise<unknown> {
      return this.answer(name as Name, person) as Promise<unknown>;
    }
  },
  'deletes an account in one step': class extends MemoryApp {
    override async addAccount(storedAs: StoredAs) {
      const person = await super.addAccount(storedAs === 'being deleted' ? 'active' : storedAs);
      if (storedAs === 'being deleted') await super.finishDeletion(person);
      return person;
    }
    override beginDeletion(person: string) {
      return super.finishDeletion(person);
    }
    override async finishDeletion() {}
  },
  'refuses to block or unblock an account whose deletion has begun': class extends MemoryApp {
    protected override change(person: string, fields: Partial<Account>) {
      if (this.accounts.get(person)?.deletionBegun) throw new AppError('BeingDeleted');
      super.change(person, fields);
    }
  },
  'a block also ends the sessions, and unblocking signs the person in again': class extends MemoryApp {
    private readonly signedOut = new Set<string>();
    override async block(person: string) {
      await super.block(person);
      this.signedOut.add(person);
    }
    override async unblock(person: string) {
      await super.unblock(person);
      this.signedOut.delete(person);
    }
    protected override mayCall(name: Name, person: string) {
      return !this.signedOut.has(person) && super.mayCall(name, person);
    }
  },
};

export interface WrongApp {
  readonly name: string;
  readonly breaks: string;
  readonly App: Make;
}

const wrong = (breaks: string, name: string, App: Make): WrongApp => ({ name, breaks, App });

const READS: readonly string[] = ['profile.read', 'notes.list'];

export const wrongApps: WrongApp[] = [
  wrong('ACTIVE-1', 'lets nobody in', class extends MemoryApp {
    protected override isActive() {
      return false;
    }
  }),
  wrong('ACTIVE-1', 'one function lets nobody in', class extends MemoryApp {
    protected override mayCall(name: Name, person: string) {
      return name !== 'export.start' && super.mayCall(name, person);
    }
  }),
  wrong('ACTIVE-1', 'one function fails for everybody who is let in', class extends MemoryApp {
    protected override serve(name: Name, person: string) {
      if (name === 'notes.list') throw new AppError('Broken');
      return super.serve(name, person);
    }
  }),
  wrong('ACTIVE-1', 'the adapter does not show what is stored', class extends MemoryApp {
    override names = ['profile.read', 'notes.add'];
    override async stored() {
      return [];
    }
  }),
  wrong('ACTIVE-1', 'the list holds nothing that only reads', class extends MemoryApp {
    override names = ['notes.add', 'visits.record'];
  }),
  ...['ACTIVE-1', 'ACTIVE-2', 'ACTIVE-3', 'ACTIVE-4', 'ACTIVE-5', 'ACTIVE-6', 'ACTIVE-7', 'ACTIVE-8', 'ACTIVE-9', 'ACTIVE-A1'].map((id) =>
    wrong(id, 'the list is empty', class extends MemoryApp {
      override names = [];
    }),
  ),

  wrong('ACTIVE-2', 'goes by the token alone', class extends MemoryApp {
    protected override isActive() {
      return true;
    }
  }),
  wrong('ACTIVE-2', 'does not look at the block', class extends MemoryApp {
    protected override isActive(account: Account | undefined) {
      return account !== undefined && !account.deletionBegun;
    }
  }),
  ...NAMES.map((forgotten) =>
    wrong('ACTIVE-2', `one function goes by the token alone: ${forgotten}`, class extends MemoryApp {
      protected override mayCall(name: Name, person: string) {
        return name === forgotten || super.mayCall(name, person);
      }
    }),
  ),
  wrong('ACTIVE-2', 'remembers that a person was active', class extends MemoryApp {
    private readonly wasActive = new Set<string>();
    protected override mayCall(name: Name, person: string) {
      if (super.mayCall(name, person)) this.wasActive.add(person);
      return this.wasActive.has(person);
    }
  }),
  wrong('ACTIVE-2', 'gives the last verdict once more while it looks again', class extends MemoryApp {
    private readonly last = new Map<string, boolean>();
    protected override mayCall(name: Name, person: string) {
      const now = super.mayCall(name, person);
      const verdict = this.last.get(person) ?? now;
      this.last.set(person, now);
      return verdict;
    }
  }),
  wrong('ACTIVE-2', 'lets everybody in at their first call', class extends MemoryApp {
    private readonly seen = new Set<string>();
    protected override mayCall(name: Name, person: string) {
      const isFirst = !this.seen.has(person);
      this.seen.add(person);
      return isFirst || super.mayCall(name, person);
    }
  }),
  wrong('ACTIVE-2', 'a refused call lifts the block', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      const account = this.accounts.get(token ?? '');
      if (account) account.blocked = false;
      return super.refuse(name, token);
    }
  }),
  wrong('ACTIVE-2', 'the third call gets through', class extends MemoryApp {
    private readonly refused = new Map<string, number>();
    protected override mayCall(name: Name, person: string) {
      if (super.mayCall(name, person)) return true;
      const calls = (this.refused.get(person) ?? 0) + 1;
      this.refused.set(person, calls);
      return calls === 3;
    }
  }),
  wrong('ACTIVE-2', 'tells a blocked person so, with an error of its own', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      if (token !== null && this.accounts.get(token)?.blocked) throw new AppError('Blocked');
      return super.refuse(name, token);
    }
  }),
  wrong('ACTIVE-2', 'the error has the same message and another code', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      try {
        return super.refuse(name, token);
      } catch (error) {
        throw token === null ? error : Object.assign(error as AppError, { code: 'Blocked' });
      }
    }
  }),
  wrong('ACTIVE-2', 'answers a blocked person nothing where a call without a session fails', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      return token === null ? super.refuse(name, token) : null;
    }
  }),

  wrong('ACTIVE-3', 'looks only at the block and at whether the account is there', class extends MemoryApp {
    protected override isActive(account: Account | undefined) {
      return account !== undefined && !account.blocked;
    }
  }),
  wrong('ACTIVE-3', 'lets an account that is being deleted read', class extends MemoryApp {
    protected override mayCall(name: Name, person: string) {
      const account = this.accounts.get(person);
      return super.mayCall(name, person) || (READS.includes(name) && account !== undefined && !account.blocked);
    }
  }),
  wrong('ACTIVE-3', 'tells a person that the account is being deleted', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      if (token !== null && this.accounts.get(token)?.deletionBegun) throw new AppError('BeingDeleted');
      return super.refuse(name, token);
    }
  }),

  wrong('ACTIVE-4', 'an account that is not there is not blocked either', class extends MemoryApp {
    protected override isActive(account: Account | undefined) {
      return !account?.blocked && !account?.deletionBegun;
    }
  }),
  wrong('ACTIVE-4', 'an account that is not there gets another error', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      if (token !== null && !this.accounts.has(token)) throw new AppError('NoSuchAccount');
      return super.refuse(name, token);
    }
  }),
  wrong('ACTIVE-4', 'the action breaks on an account that is not there', class extends MemoryApp {
    protected override mayCall(name: Name, person: string) {
      if (name === 'export.start' && !this.accounts.has(person)) throw new TypeError("Cannot read properties of null (reading 'blocked')");
      return super.mayCall(name, person);
    }
  }),

  wrong('ACTIVE-5', 'writes before it looks at the account', class extends MemoryApp {
    protected override answer(name: Name, token: string | null) {
      if (name === 'notes.add' && token !== null) this.rows.push({ owner: token, text: 'Another note' });
      return super.answer(name, token);
    }
  }),
  wrong('ACTIVE-5', 'starts the job before it looks at the account', class extends MemoryApp {
    protected override answer(name: Name, token: string | null) {
      if (name === 'export.start' && token !== null && !this.mayCall(name, token)) this.jobs.push(`export for ${token}`);
      return super.answer(name, token);
    }
  }),
  wrong('ACTIVE-5', 'makes a new account for a token whose account is gone', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      if (token !== null && !this.accounts.has(token)) this.accounts.set(token, { name: 'New', blocked: true, deletionBegun: false });
      return super.refuse(name, token);
    }
  }),
  wrong('ACTIVE-5', 'notes the second refused call of an account that is being deleted', class extends MemoryApp {
    private readonly refused = new Set<string>();
    protected override refuse(name: Name, token: string | null) {
      if (token !== null && this.accounts.get(token)?.deletionBegun) {
        if (this.refused.has(token)) this.rows.push({ owner: token, text: 'Refused again' });
        this.refused.add(token);
      }
      return super.refuse(name, token);
    }
  }),
  wrong('ACTIVE-5', 'stores something for a call without a session', class extends MemoryApp {
    protected override refuse(name: Name, token: string | null) {
      if (token === null && name === 'visits.record') this.rows.push({ owner: 'nobody', text: 'A visit' });
      return super.refuse(name, token);
    }
  }),

  wrong('ACTIVE-6', 'a block is for ever', class extends MemoryApp {
    override async unblock() {}
  }),
  wrong('ACTIVE-6', 'remembers a refusal', class extends MemoryApp {
    private readonly wasRefused = new Set<string>();
    protected override mayCall(name: Name, person: string) {
      if (!super.mayCall(name, person)) this.wasRefused.add(person);
      return !this.wasRefused.has(person);
    }
  }),
  wrong('ACTIVE-6', 'an account that was unblocked can only read', class extends MemoryApp {
    private readonly wasBlocked = new Set<string>();
    override async block(person: string) {
      await super.block(person);
      this.wasBlocked.add(person);
    }
    protected override mayCall(name: Name, person: string) {
      return super.mayCall(name, person) && (READS.includes(name) || !this.wasBlocked.has(person));
    }
  }),
  wrong('ACTIVE-6', 'an account that was unblocked once is never blocked again', class extends MemoryApp {
    private readonly trusted = new Set<string>();
    override async unblock(person: string) {
      await super.unblock(person);
      this.trusted.add(person);
    }
    protected override isActive(account: Account | undefined) {
      return super.isActive(account) || (account !== undefined && [...this.trusted].some((person) => this.accounts.get(person) === account));
    }
  }),
  wrong('ACTIVE-6', 'only the first block can be taken away', class extends MemoryApp {
    private readonly unblocked = new Set<string>();
    override async unblock(person: string) {
      if (!this.unblocked.has(person)) await super.unblock(person);
      this.unblocked.add(person);
    }
  }),

  wrong('ACTIVE-7', 'keeps one status, so unblocking opens an account that is being deleted', class extends MemoryApp {
    override async unblock(person: string) {
      this.change(person, { blocked: false, deletionBegun: false });
    }
  }),
  wrong('ACTIVE-7', 'unblocking brings an account back that is gone', class extends MemoryApp {
    override async unblock(person: string) {
      const account = this.accounts.get(person);
      this.accounts.set(person, { name: 'Back again', deletionBegun: false, ...account, blocked: false });
    }
  }),

  wrong('ACTIVE-8', 'a block shuts everybody out', class extends MemoryApp {
    protected override isActive(account: Account | undefined) {
      return super.isActive(account) && ![...this.accounts.values()].some(({ blocked }) => blocked);
    }
  }),
  wrong('ACTIVE-8', 'a deletion that has begun shuts everybody out', class extends MemoryApp {
    protected override isActive(account: Account | undefined) {
      return super.isActive(account) && ![...this.accounts.values()].some(({ deletionBegun }) => deletionBegun);
    }
  }),
  wrong('ACTIVE-8', 'a finished deletion takes the accounts along that were added before it', class extends MemoryApp {
    override async finishDeletion(person: string) {
      await super.finishDeletion(person);
      this.accounts.clear();
    }
  }),
  wrong('ACTIVE-8', 'the verdict on the last caller is the verdict on the next one', class extends MemoryApp {
    private last: boolean | undefined;
    protected override mayCall(name: Name, person: string) {
      const verdict = this.last ?? super.mayCall(name, person);
      this.last = super.mayCall(name, person);
      return verdict;
    }
  }),

  wrong('ACTIVE-9', 'reads the block from a field with a new name', class extends MemoryApp {
    private readonly blockedNow = new Set<string>();
    override async block(person: string) {
      this.blockedNow.add(person);
    }
    override async unblock(person: string) {
      this.blockedNow.delete(person);
    }
    protected override mayCall(_name: Name, person: string) {
      const account = this.accounts.get(person);
      return account !== undefined && !account.deletionBegun && !this.blockedNow.has(person);
    }
  }),
  wrong('ACTIVE-9', 'reads a stored block, but takes away only its own', class extends MemoryApp {
    private readonly blockedNow = new Set<string>();
    override async block(person: string) {
      this.blockedNow.add(person);
    }
    override async unblock(person: string) {
      this.blockedNow.delete(person);
    }
    protected override mayCall(name: Name, person: string) {
      return super.mayCall(name, person) && !this.blockedNow.has(person);
    }
  }),
  wrong('ACTIVE-9', 'reads the deletion from a field with a new name', class extends MemoryApp {
    private readonly deletedNow = new Set<string>();
    override async beginDeletion(person: string) {
      this.deletedNow.add(person);
    }
    protected override mayCall(_name: Name, person: string) {
      const account = this.accounts.get(person);
      return account !== undefined && !account.blocked && !this.deletedNow.has(person);
    }
  }),

  wrong('ACTIVE-A1', 'after two blocks, a deletion that has begun is no longer seen', class extends MemoryApp {
    private readonly blocks = new Map<Account, number>();
    override async block(person: string) {
      await super.block(person);
      const account = this.accounts.get(person)!;
      this.blocks.set(account, (this.blocks.get(account) ?? 0) + 1);
    }
    protected override isActive(account: Account | undefined) {
      return super.isActive(account) || (account !== undefined && !account.blocked && (this.blocks.get(account) ?? 0) >= 2);
    }
  }),
  wrong('ACTIVE-A1', 'forgets the block when the deletion of an account that was blocked twice begins', class extends MemoryApp {
    private readonly unblocked = new Set<string>();
    override async unblock(person: string) {
      await super.unblock(person);
      this.unblocked.add(person);
    }
    override async beginDeletion(person: string) {
      const reopens = this.unblocked.has(person) && this.accounts.get(person)!.blocked;
      this.change(person, reopens ? { blocked: false } : { deletionBegun: true });
    }
  }),
];
