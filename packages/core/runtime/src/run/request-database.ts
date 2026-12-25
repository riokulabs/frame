// The database as one request sees it. All that a request reads goes through this object: the member, the roles and the
// records. So its questions share one transaction, and what a request costs can be limited in this one place.
import type { Asker, Principal } from "@unpublished/access";
import { atOf, type BearersIn, roleStore } from "@unpublished/data";
import { type Database, readingOn, type Session } from "@unpublished/database";
import { heardOfCaller } from "./queues.ts";
import { reached } from "./reached.ts";

export interface RequestDatabase {
  /** Only `read` works. */
  readonly database: Database;
  memberOf(user: string, workspaceId: string): Promise<Asker | undefined>;
  /** With the roles that count in the transaction of a question. Each transaction looks them up once. */
  bearersOf(asker: Asker): BearersIn;
  /** For an action: it needs a connection of its own, and what it saved has to be there for the next question. */
  renew(): Promise<void>;
  /** From then on, each question rejects. Code can keep what it got, and nobody would check its rights any more. */
  end(): Promise<void>;
}

export function databaseForRequest(database: Database, signal?: AbortSignal): RequestDatabase {
  const { read, renew, end } = readingOn(database, signal);
  /** They go with the transaction in which they were read, so a right that was taken away counts in none after it. */
  const known = new WeakMap<Session, { readonly asker: Asker; readonly bearers: readonly Principal[] }>();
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
    memberOf: (user, workspaceId) =>
      reached(
        read(workspaceId, async (session) => {
          const found = await roleStore.memberOf(atOf(session), user);
          heardOfCaller(found === undefined ? "not here" : "counts");
          if (found === undefined) {
            return undefined;
          }
          const asker: Asker = { kind: "member", member: found.member };
          known.set(session, { asker, bearers: [found] });
          return asker;
        }),
      ),
    bearersOf: (asker) => async (session) => {
      const before = known.get(session);
      if (before?.asker === asker) {
        return before.bearers;
      }
      const bearers = await roleStore.principalsOf(atOf(session), asker);
      known.set(session, { asker, bearers });
      return bearers;
    },
    renew,
    end,
  };
}
