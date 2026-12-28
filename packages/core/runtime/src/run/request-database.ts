// The database as one request sees it. All that a request reads goes through this object: the member, the roles and the
// records. So its questions share one transaction, and what a request costs can be limited in this one place.
import type { Asker, Principal } from "@unpublished/access";
import { type Beforehand, CallerLeft } from "@unpublished/actions";
import { WorkspaceError } from "@unpublished/control-plane";
import { atOf, type BearersIn, guessesOn, type makeRecordStore, roleStore } from "@unpublished/data";
import { type Database, readingOn, type Session } from "@unpublished/database";
import { togetherNow } from "./look.ts";
import { arriveAt, heardOfCaller } from "./queues.ts";
import { reached } from "./reached.ts";

type Store = Pick<ReturnType<typeof makeRecordStore>, "answerOf" | "missing" | "read">;

export interface RequestDatabase {
  /** Only `read` works. */
  readonly database: Database;
  memberOf(user: string, workspaceId: string): Promise<Asker | undefined>;
  /** Those that count now. In a look, they are asked for once, together with those of all others. */
  lookUp(asker: Asker, workspaceId: string): Promise<readonly Principal[]>;
  /** With the roles that count in the transaction of a question. Each transaction looks them up once. */
  bearersOf(asker: Asker): BearersIn;
  /** Who they were last time. It only says how a question is written (RFC 81 rule 9). */
  guessFor(workspaceId: string, asker: Asker): ReturnType<ReturnType<typeof guessesOn>["for"]>;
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
  const guesses = guessesOn(database);
  /** They go with the transaction in which they were read, so a right that was taken away counts in none after it. */
  const known = new WeakMap<Session, Map<Asker, readonly Principal[]>>();
  const knownIn = (session: Session) => {
    const those = known.get(session) ?? new Map<Asker, readonly Principal[]>();
    known.set(session, those);
    return those;
  };
  /** What a look has found out of each. It ends right after it, so nothing here grows old. */
  const inLook = new Map<Asker, readonly Principal[]>();
  const lookingUp = (asker: Asker) => async (session: Session) => {
    const before = knownIn(session).get(asker);
    if (before !== undefined) {
      return before;
    }
    const bearers = await roleStore.principalsOf(atOf(session), asker);
    knownIn(session).set(asker, bearers);
    guesses.remember(session.workspaceId, asker, bearers);
    return bearers;
  };
  const bearersOf: RequestDatabase["bearersOf"] = (asker) =>
    Object.assign(lookingUp(asker), {
      guessed(session: Session) {
        const isKnown = knownIn(session).has(asker);
        const guess = isKnown ? undefined : guesses.for(session.workspaceId, asker);
        const said = () => void (guess && knownIn(session).set(asker, [guess.principal]));
        return guess && { bearers: [guess.principal], guess: { ...guess, said } };
      },
    });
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
      const each = (users: readonly string[]) =>
        read(workspaceId, async (session) => {
          const members = await roleStore.membersOf(atOf(session), users);
          return users.map((one): Asker | undefined => {
            const found = members.get(one);
            heardOfCaller(found === undefined ? "not here" : "counts", workspaceId);
            if (found === undefined) {
              return undefined;
            }
            const asker: Asker = { kind: "member", member: found.member };
            knownIn(session).set(asker, [found]);
            inLook.set(asker, [found]);
            return asker;
          });
        });
      const together = togetherNow();
      return reached(
        together ? together.ask(`member of ${workspaceId}`, user, each) : each([user]).then(([asker]) => asker),
      );
    },
    async lookUp(asker, workspaceId) {
      const together = togetherNow();
      if (together === undefined) {
        return reached(read(workspaceId, bearersOf(asker)));
      }
      const each = (askers: readonly Asker[]) =>
        read(workspaceId, async (session) => {
          const found = await roleStore.principalsOfEach(atOf(session), askers);
          askers.forEach((one, index) => void inLook.set(one, found[index] ?? []));
          return found;
        });
      return inLook.get(asker) ?? reached(together.ask(`roles in ${workspaceId}`, asker, each));
    },
    bearersOf,
    guessFor: (workspaceId, asker) => guesses.for(workspaceId, asker),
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
