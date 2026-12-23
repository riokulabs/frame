// A `data` that keeps its records in memory. It has the forms of RFC 24, and only as much of its rules as an action needs.
import type { Asker, Principal } from "@unpublished/access";
import type { RunnerOptions } from "@unpublished/actions";
import type { Collection, RecordValues } from "@unpublished/contracts";
import {
  type Attempt,
  type Change,
  type ChangePart,
  type CommitHead,
  DataError,
  type NamedRecord,
  type Save,
} from "@unpublished/data";

export interface Saved {
  readonly workspaceId: string;
  readonly head: CommitHead;
  readonly part: ChangePart;
  readonly bearers: readonly Principal[];
  readonly records: readonly (RecordValues & { readonly collection: string; readonly id: string })[];
}

type Store = RunnerOptions["data"];
export interface Memory extends Store {
  /** What was saved, one entry for each action. */
  readonly saved: Saved[];
  /** How often a transaction began. */
  begun: number;
}

export interface MemoryOptions {
  readonly names: readonly string[];
  /** Gives the error for a new record that these may not create. */
  readonly refuse?: (bearers: readonly Principal[], values: RecordValues) => Error | undefined;
  /** Whether the reader may read the new record. */
  readonly shows?: (readers: readonly Principal[], values: RecordValues) => boolean;
  /** Whether each of these may read this record, and it is there. */
  readonly holds?: (record: NamedRecord) => boolean;
  /** How many tries end in a collision, once their work is done. */
  readonly collisions?: number;
}

export function memoryData(options: MemoryOptions): Memory {
  const { names, refuse = () => undefined, shows = () => true, holds = () => false, collisions = 0 } = options;
  const saved: Saved[] = [];
  const memory: Memory = {
    saved,
    begun: 0,
    at: (workspaceId, work) => work({ workspaceId }),
    missing: async (_, named) => named.flatMap((record, index) => (holds(record) ? [] : [index])),
    // Once, and then again 3 times at most (RFC 16 rule 19).
    attempt: async (workspaceId, work, signal) => {
      for (let tried = 1; ; tried += 1) {
        signal.throwIfAborted();
        memory.begun += 1;
        const written: Saved[] = [];
        try {
          const answer = await work({
            at: { workspaceId },
            claimKey: notHere,
            saveAnswer: notHere,
            begin: (head) => saveIn({ workspaceId, head, written }),
          } satisfies Attempt);
          signal.throwIfAborted();
          if (tried <= collisions) {
            throw collision();
          }
          saved.push(...written); // Only here, so everything that throws leaves nothing.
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
  const saveIn = ({ workspaceId, head, written }: Pick<Saved, "workspaceId" | "head"> & { written: Saved[] }): Save => {
    const records: Saved["records"][number][] = [];
    return {
      part: (part, bearers) => {
        written.push({ workspaceId, head, part, bearers, records });
        const create: Collection["create"] = async (values) => {
          const refusal = "workspaceId" in values ? noSuchField() : refuse(bearers, values);
          if (refusal !== undefined) {
            throw refusal;
          }
          const id = values.id ?? head.newId();
          return { id, version: 1, values };
        };
        const collectionOf = (name: string): Collection => ({
          ...{ get: notHere, update: notHere, add: notHere },
          create: async (values) => {
            const { id, version } = await create(values);
            records.push({ ...values, collection: name, id });
            return { id, version };
          },
        });
        const data = (name: string) => (names.includes(name) ? collectionOf(name) : notHere());
        return { data, repeated: false, move: notHere };
      },
      load: async (named) => {
        if (!named.every(holds)) {
          throw new DataError("data.not_found", "secret-text");
        }
      },
      changed: (readers) => records.filter((values) => shows(readers, values)).map(changeOf),
      end: async () => {},
    };
  };
  return memory;
}

const changeOf = ({ collection, id, ...after }: Saved["records"][number]): Change => ({
  ...{ collection: { owner: "app", id: `col_${collection}` }, id, kind: "create", version: 1, after },
});
/** What the database says when another transaction is in the way. */
export const collision = () => Object.assign(new Error("collision"), { code: "database.conflict" });
const noSuchField = () => new DataError("input.invalid", "There is no such field.", ["workspaceId"]);
const notHere = (): never => {
  throw new Error("The data in memory cannot do this.");
};

/** The roles of a member in a workspace: "A ana" gives those of Ana in A. */
export const principalsIn =
  (roles: Readonly<Record<string, readonly string[]>>): RunnerOptions["principalsOf"] =>
  async ({ workspaceId }, asker: Asker) =>
    "member" in asker && asker.kind !== "agent"
      ? [{ kind: "member", member: asker.member, roles: roles[`${workspaceId} ${asker.member}`] ?? [] }]
      : [];
