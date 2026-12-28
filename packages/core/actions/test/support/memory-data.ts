// A `data` that keeps its records in memory. It has the forms of RFC 24, and only as much of its rules as an action needs.
import type { Asker, Principal } from "@unpublished/access";
import type { RunnerOptions } from "@unpublished/actions";
import type { Collection, FoundRecord, Json, RecordValues, Seen } from "@unpublished/contracts";
import {
  type Attempt,
  type Change,
  type ChangePart,
  type CommitHead,
  type DataError,
  type Happened,
  type NamedRecord,
  type NewJob,
  type PartAccess,
  RaisedDataError,
  type Save,
} from "@unpublished/data";

export interface Saved {
  readonly workspaceId: string;
  readonly head: CommitHead;
  readonly part: ChangePart;
  readonly bearers: readonly Principal[];
  readonly records: readonly (RecordValues & {
    readonly collection: string;
    readonly id: string;
    readonly version?: number;
  })[];
}

export interface Asked {
  readonly collection: string;
  readonly id: string;
  /** Absent for an update. */
  readonly transition?: string;
  readonly values: RecordValues;
  readonly seen: Seen | undefined;
  readonly part: ChangePart;
}

type Kept = Saved["records"][number];
type Store = RunnerOptions["data"];
export interface Memory extends Store {
  /** What was saved, one entry for each action. */
  readonly saved: Saved[];
  /** Each change of a record that is there, as it was asked for, also in a try that was undone. */
  readonly asked: Asked[];
  /** The version that was handed over for each record that the input named, in the order of the calls. */
  readonly loaded: (Seen | undefined)[];
  /** Those that were saved with their action. */
  readonly jobs: NewJob[];
  /** The jobs that somebody runs, as `id token`. */
  readonly running: Set<string>;
  /** How often a try came as far as saving. Before that, nothing is locked and nothing is written. */
  begun: number;
  /** What was saved with a repeat key, by the key. */
  readonly answers: Map<string, { readonly inputHash: string; readonly answer: Json }>;
}

export interface MemoryOptions {
  readonly names: readonly string[];
  /** Gives the error for a new record that these may not create. */
  readonly refuse?: (bearers: readonly Principal[], values: RecordValues) => Error | undefined;
  /** Gives the error for the target of an action from code, whose right does not hold for this record. */
  readonly refuseOn?: (id: string, action: NonNullable<NamedRecord["action"]>) => DataError | undefined;
  /** Gives the error for how the records are at the end. */
  readonly refuseEnd?: (head: CommitHead) => Error | undefined;
  /** What the change tells of its records at the end. Without it: nothing. */
  readonly happened?: readonly Happened[];
  /** Whether these may read the record, as it is now. */
  readonly shows?: (readers: readonly Principal[], values: RecordValues) => boolean;
  /** Whether these may read this field of it. */
  readonly showsField?: (readers: readonly Principal[], field: string) => boolean;
  /**
   * Records that are there before the action, each version of one behind the version before it. Without this list, only
   * what the action made can be read.
   */
  readonly there?: readonly Kept[];
  /** Those that are deleted. */
  readonly trash?: readonly Kept[];
  /** What each transition sets, such as `{ "task.close": { status: "closed" } }`. */
  readonly moves?: Readonly<Record<string, RecordValues>>;
  /** Whether each of these may read this record, and it is there. Without it, `there` and `shows` say so. */
  readonly holds?: (record: NamedRecord) => boolean;
  /** What happens in place of saving, once the answer is kept, such as a connection that breaks. */
  readonly onSave?: () => void;
  /** The secrets of tokens that count no more. */
  readonly ended?: ReadonlySet<string>;
  /** How many tries end in a collision, once their work is done. */
  readonly collisions?: number;
}

/** For a collection of a test that uses only one of its methods. */
export const onlyFails = {
  get: notHere,
  find: notHere,
  page: notHere,
  each: notHere,
  findOne: notHere,
  exists: notHere,
  count: notHere,
  sum: notHere,
  history: notHere,
  create: notHere,
  delete: notHere,
  add: notHere,
};

export function memoryData(options: MemoryOptions): Memory {
  const { collisions = 0 } = options;
  const { holds, get, finding } = readingFrom(options, []);
  const saved: Saved[] = [];
  const asked: Asked[] = [];
  const jobs: NewJob[] = [];
  const memory: Memory = {
    saved,
    asked,
    loaded: [],
    jobs,
    running: new Set(),
    begun: 0,
    answers: new Map(),
    answerOf: async (_, { key }) => memory.answers.get(key),
    at: (workspaceId, work) => work({ workspaceId }),
    read: (_, readers) => (collection) => ({
      ...finding(readers, collection),
      get: (id, { select } = {}) => get(readers, { collection, id }, select),
    }),
    missing: async (_, named) => named.flatMap((record, index) => (holds(record) ? [] : [index])),
    // Once, and then again 3 times at most (RFC 16 rule 19).
    attempt: async (workspaceId, work, signal) => {
      for (let tried = 1; ; tried += 1) {
        signal.throwIfAborted();
        const written: Saved[] = [];
        const enqueued: NewJob[] = [];
        const looked = new Set<string>();
        let kept: (() => void) | undefined;
        let ended = "";
        let hash = "";
        try {
          const answer = await work({
            at: { workspaceId },
            // Nobody is known from last time.
            guessed: () => undefined,
            lockAsGuessed: async () => false,
            remember: () => {},
            claimKey: async ({ key }, inputHash) => {
              hash = inputHash;
              return memory.answers.has(key) ? "there" : "new";
            },
            saveAnswer: async ({ key }, answer) => {
              kept = () => memory.answers.set(key, { inputHash: hash, answer });
            },
            endJob: async ({ id, token }) => {
              ended = `${id} ${token}`;
              return memory.running.has(ended);
            },
            missing: async (named) => {
              for (const { collection, id } of named) {
                looked.add(`${collection} ${id}`);
              }
              return named.flatMap((record, index) => (holds(record) ? [] : [index]));
            },
            secretCounts: async (_, secret) => !options.ended?.has(secret),
            startJobs: async (started) => {
              enqueued.push(...started);
            },
            begin: (head) => {
              memory.begun += 1;
              return saveIn(options, memory, { workspaceId, head, written, enqueued, looked });
            },
          } satisfies Attempt);
          signal.throwIfAborted();
          if (tried <= collisions) {
            throw collision();
          }
          kept?.();
          memory.running.delete(ended);
          jobs.push(...enqueued);
          saved.push(...written); // Only here, so everything that throws leaves nothing.
          options.onSave?.();
          return answer;
        } catch (error) {
          const isCollision = error instanceof Error && "code" in error && error.code === "database.conflict";
          if (!isCollision || tried > 3) {
            throw error;
          }
        }
      }
    },
  };
  return memory;
}

/** One try of one action. */
function saveIn(
  options: MemoryOptions,
  { asked, loaded }: Pick<Memory, "asked" | "loaded">,
  {
    workspaceId,
    head,
    written,
    enqueued,
    looked,
  }: Pick<Saved, "workspaceId" | "head"> & { written: Saved[]; enqueued: NewJob[]; looked: ReadonlySet<string> },
): Save {
  const { names, refuse = () => undefined, refuseOn = () => undefined, moves = {} } = options;
  const records: Kept[] = [];
  const { get, finding, changed, holds, changedSince } = readingFrom(options, records);
  let hasPart = false;
  return {
    part: (part, bearers) => {
      if (!hasPart) {
        written.push({ workspaceId, head, part, bearers, records });
      }
      hasPart = true; // A later one only reads.
      const create: Collection["create"] = async (values) => {
        const refusal = "workspaceId" in values ? noSuchField() : refuse(bearers, values);
        if (refusal !== undefined) {
          throw refusal;
        }
        const id = values.id ?? head.newId();
        return { id, version: 1, values };
      };
      const change = async (one: Omit<Asked, "part">) => {
        const { collection, id, transition, values, seen } = one;
        asked.push({ ...one, part });
        const { version, ...before } = await get(bearers, { collection, id });
        const error =
          refuse(bearers, values) ?? wrongVersion(version, seen, (since) => changedSince(bearers, one, since));
        if (error !== undefined) {
          throw error;
        }
        const moved = transition === undefined ? {} : moves[`${collection}.${transition}`];
        records.push({ ...before, ...values, ...moved, collection, id, version: version + 1 });
        return { version: version + 1 };
      };
      const collectionOf = (name: string): Collection => ({
        ...finding(bearers, name),
        add: notHere,
        update: (id, values, seen) => change({ collection: name, id, values, seen }),
        delete: async (id, seen) => {
          await change({ collection: name, id, values: {}, seen });
        },
        get: (id, { select } = {}) => get(bearers, { collection: name, id }, select),
        create: async (values) => {
          const { id, version } = await create(values);
          records.push({ ...values, collection: name, id });
          return { id, version };
        },
      });
      const data = (name: string) => (names.includes(name) ? collectionOf(name) : notHere());
      const move: PartAccess["move"] = (collection, id, transition, values, seen) =>
        change({ collection, id, transition, values, seen });
      const restore: PartAccess["restore"] = async (collection, id) => {
        const [record] = (options.trash ?? []).filter((one) => one.collection === collection && one.id === id);
        const version = (record?.version ?? 1) + 1;
        records.push({ ...(record ?? notHere()), version });
        return { version };
      };
      return { place: 0, data, repeated: false, move, restore };
    },
    load: async (named, { areFound = false } = {}) => {
      // `data` does not look again then, so somebody else has to have done it in this same try.
      if (areFound && !named.every(({ collection, id }) => looked.has(`${collection} ${id}`))) {
        throw new Error("Nobody has looked for these records in this try.");
      }
      loaded.push(...named.map(({ seen }) => seen));
      if (!named.every(holds)) {
        throw new RaisedDataError("data.not_found", "secret-text");
      }
      const refusal = named.flatMap(({ id, action }) => (action && refuseOn(id, action)) ?? [])[0];
      if (refusal !== undefined) {
        throw refusal;
      }
    },
    missing: async (named) => named.flatMap((record, index) => (holds(record) ? [] : [index])),
    hasRead: () => false,
    changed,
    async end(_, jobs = [], follow) {
      const refusal = options.refuseEnd?.(head);
      if (refusal !== undefined) {
        throw refusal;
      }
      await follow?.(options.happened ?? [], async () => {});
      enqueued.push(...jobs);
    },
  };
}

/** What somebody may read of `records`, which this action made, and of those that were there. */
function readingFrom(options: MemoryOptions, records: readonly Kept[]) {
  const { shows = () => true, showsField = () => true, there } = options;
  const fieldsFor = (readers: readonly Principal[], { collection: _, id: __, version: ___, ...values }: Kept) =>
    Object.fromEntries(Object.entries(values).filter(([field]) => showsField(readers, field)));
  const get = async (
    readers: readonly Principal[],
    { collection, id }: Pick<Kept, "collection" | "id">,
    select?: readonly string[],
  ) => {
    const record = [...(there ?? []), ...records].findLast((one) => one.collection === collection && one.id === id);
    if (record === undefined && there === undefined) {
      return notHere();
    }
    if (record === undefined || !shows(readers, record)) {
      throw new RaisedDataError("data.not_found", "secret-text");
    }
    if (select?.some((field) => !showsField(readers, field))) {
      throw new RaisedDataError("access.field_denied", "secret-text");
    }
    const values = Object.entries(fieldsFor(readers, record));
    const shown = values.filter(([field]) => select?.includes(field) ?? true);
    return { ...Object.fromEntries(shown), id, version: record.version ?? 1 };
  };
  /** Only those whose values are the same. It reads nothing else of a question. */
  const finding = (readers: readonly Principal[], collection: string) => {
    const findOne = async (values: RecordValues) => {
      const found = [...(there ?? []), ...records].find(
        (one) =>
          one.collection === collection &&
          shows(readers, one) &&
          Object.entries(values).every(([field, value]) => one[field] === value),
      );
      return found && ({ ...fieldsFor(readers, found), id: found.id, version: found.version ?? 1 } as FoundRecord);
    };
    return {
      findOne,
      find: async (question: object) => {
        const found = "where" in question ? notHere() : await findOne({});
        return found === undefined ? [] : [found];
      },
      page: notHere,
      exists: async (values: RecordValues) => (await findOne(values)) !== undefined,
      each: notHere,
      count: notHere,
      sum: notHere,
      history: notHere,
    };
  };
  const changed = (readers: readonly Principal[]): Change[] =>
    records
      .filter((record) => shows(readers, record))
      .map((record) => ({
        collection: { owner: "app", id: `col_${record.collection}` },
        kind: there?.some(({ id }) => id === record.id) ? "update" : "create",
        ...{ id: record.id, version: record.version ?? 1, after: fieldsFor(readers, record) },
      }));
  const isThere = ({ collection, id, readers, restoredAt }: NamedRecord) =>
    ((restoredAt === undefined ? there : options.trash) ?? []).some(
      (one) => one.collection === collection && one.id === id && shows(readers, one),
    );
  /** The names of the fields that got another value in a later version than this one (RFC 24 rule 13). */
  const changedSince = (
    readers: readonly Principal[],
    { collection, id }: Pick<Kept, "collection" | "id">,
    since: number,
  ) => {
    const versions = (there ?? []).filter((one) => one.collection === collection && one.id === id);
    const names = versions.flatMap((one, index) => {
      const [before, after] = [versions[index - 1], fieldsFor(readers, one)];
      const isLater = before !== undefined && (one.version ?? 1) > since;
      return isLater ? Object.keys(after).filter((field) => after[field] !== before[field]) : [];
    });
    return [...new Set(names)];
  };
  return { get, finding, changed, changedSince, holds: options.holds ?? isThere };
}

/** What the database says when another transaction is in the way. */
export const collision = () => Object.assign(new Error("collision"), { code: "database.conflict" });
/** Rules 10 and 12 of RFC 24, as if each version had replaced a value. */
function wrongVersion(
  version: number,
  seen: Seen | undefined,
  changedSince: (version: number) => readonly string[],
): Error | undefined {
  if (seen === undefined) {
    return new RaisedDataError("data.version_required", "Say which version you saw.");
  }
  const sent = seen.version ?? seen.expectedEditVersion ?? 0;
  return sent === version
    ? undefined
    : new RaisedDataError("data.version_conflict", "The record changed after you read it.", [], {
        version,
        changed: changedSince(sent),
      });
}
const noSuchField = () => new RaisedDataError("input.invalid", "There is no such field.", ["workspaceId"]);
function notHere(): never {
  throw new Error("The data in memory cannot do this.");
}

/** The roles of a member in a workspace: "A ana" gives those of Ana in A. */
export const principalsIn =
  (roles: Readonly<Record<string, readonly string[]>>): RunnerOptions["principalsOf"] =>
  async ({ workspaceId }, asker: Asker) =>
    "member" in asker && asker.kind !== "agent"
      ? [{ kind: "member", member: asker.member, roles: roles[`${workspaceId} ${asker.member}`] ?? [] }]
      : [];
