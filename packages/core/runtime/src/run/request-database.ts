// The database as one request sees it. All that a request reads goes through this object: the member, the roles and the
// records. So its questions share one transaction, and what a request costs can be limited in this one place.
import type { Asker, Principal } from "@unpublished/access";
import { type Beforehand, CallerLeft } from "@unpublished/actions";
import { WorkspaceError } from "@unpublished/control-plane";
import { atOf, type BearersIn, type makeRecordStore, roleStore } from "@unpublished/data";
import { type Database, readingOn, type Session } from "@unpublished/database";
import { arriveAt, heardOfCaller } from "./queues.ts";
import { reached } from "./reached.ts";

type Store = Pick<ReturnType<typeof makeRecordStore>, "answerOf" | "missing" | "read">;

export interface RequestDatabase {
  /** Only `read` works. */
  readonly database: Database;
  memberOf(user: string, workspaceId: string): Promise<Asker | undefined>;
  /** With the roles that count in the transaction of a question. Each transaction looks them up once. */
  bearersOf(asker: Asker): BearersIn;
  /** What an action asks before it begins, with a `store` on this database. */
  beforehand(store: Store, at: { readonly workspaceId: string; readonly asker: Asker }): Beforehand;
  /** Whether this failed only because the caller is gone. Nobody waits for the answer then, and it is no fault of the app. */
  isBecauseLeft(error: unknown): boolean;
  /** For an action: it needs a connection of its own, and what it saved has to be there for the next question. */
  renew(): Promise<void>;
  /** From then on, each question rejects. Code can keep what it got, and nobody would check its rights any more. */
  end(): Promise<void>;
}

export function databaseForRequest(database: Database, signal?: AbortSignal): RequestDatabase {
  const { read, renew, end } = readingOn(database, signal);
  /** They go with the transaction in which they were read, so a right that was taken away counts in none after it. */
  const known = new WeakMap<Session, { readonly asker: Asker; readonly bearers: readonly Principal[] }>();
  const bearersOf: RequestDatabase["bearersOf"] = (asker) => async (session) => {
    const before = known.get(session);
    if (before?.asker === asker) {
      return before.bearers;
    }
    const bearers = await roleStore.principalsOf(atOf(session), asker);
    known.set(session, { asker, bearers });
    return bearers;
  };
  /** The server knows this reason, whatever failed because of it. */
  const callerLeft = () => new CallerLeft("The caller is gone.", { cause: signal?.reason });
  const unlessLeft = <T>(question: Promise<T>): Promise<T> =>
    question.catch((error: unknown) => {
      throw signal?.aborted ? callerLeft() : error;
    });
  return {
    database: {
      engine: database.engine,
      read,
      async transaction() {
        throw new TypeError("A request that reads cannot change anything.");
      },
      async close() {
        throw new TypeError("A request cannot close the database of its app.");
      },
    },
    async memberOf(user, workspaceId) {
      if (!(await arriveAt(workspaceId))) {
        throw new WorkspaceError(undefined);
      }
      return reached(
        read(workspaceId, async (session) => {
          const found = await roleStore.memberOf(atOf(session), user);
          heardOfCaller(found === undefined ? "not here" : "counts", workspaceId);
          if (found === undefined) {
            return undefined;
          }
          const asker: Asker = { kind: "member", member: found.member };
          known.set(session, { asker, bearers: [found] });
          return asker;
        }),
      );
    },
    bearersOf,
    beforehand: ({ answerOf, missing, read: readAs }, { workspaceId, asker }) => ({
      principals: () => unlessLeft(read(workspaceId, bearersOf(asker))),
      answerOf: (...given) => unlessLeft(answerOf(...given)),
      missing: (...given) => unlessLeft(missing(...given)),
      read: (...given) => {
        const records = readAs(...given);
        return (name) => {
          const collection = records(name);
          return { ...collection, get: (...asked) => unlessLeft(collection.get(...asked)) };
        };
      },
      async end() {
        await renew();
        // The last question may have had its answer all the same. Without this, an action would begin for nobody.
        if (signal?.aborted) {
          throw callerLeft();
        }
      },
    }),
    isBecauseLeft: (error) => signal?.aborted === true && error === signal.reason,
    renew,
    end,
  };
}
