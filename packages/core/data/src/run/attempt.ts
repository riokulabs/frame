// Runs the functions of `actions` in the database, and never gives them the database itself (RFC 24 rule 51).
import { onceEach } from "@unpublished/access";
import { type Database, DatabaseError, type Session } from "@unpublished/database";
import { remove } from "../delete/delete.ts";
import { giveOut } from "../give-out/give-out.ts";
import { type HoldingSession, holdingOver } from "../held-writes.ts";
import { restore } from "../restore/restore.ts";
import {
  type At,
  type Attempt,
  answersIn,
  claimKey,
  endJob,
  endOf,
  type LockedRow,
  lockWithWho,
  type RecordStore,
  saveAnswer,
  savesOf,
  secretCounts,
  writeJobs,
} from "../save/save.ts";
import { type Guess, guessesOn, isAnswer, principalsOf } from "../who/who.ts";
import { historyOf } from "./history-of.ts";
import { missingFrom, missingIn } from "./missing.ts";
import { readFrom } from "./read-access.ts";

/** Kept apart from `At`, so that whoever holds one cannot reach the session. */
const sessions = new WeakMap<At, Session>();

/** For whoever has the session already. */
export function atOf(session: Session): At {
  const at = Object.freeze({ workspaceId: session.workspaceId });
  sessions.set(at, session);
  return at;
}

/** For this package alone. */
export function sessionOf(at: At): Session {
  const session = sessions.get(at);
  if (session === undefined) {
    throw new TypeError('This place in the database did not come from "attempt" or "at". Pass on the one they gave.');
  }
  return session;
}

/** The only one that may go by the roles of last time. */
interface FirstTry {
  /** Of the statement that was written for them. */
  failed?: { readonly guess: Guess; readonly error: unknown };
}

/** Whether all of it has to run once more, because the statement was written for the roles of last time. An abort is the answer at once. */
async function isOfGuess(
  database: Database,
  workspaceId: string,
  { guess, error }: NonNullable<FirstTry["failed"]>,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) {
    return false;
  }
  const whoNow = () => database.read(workspaceId, (session) => principalsOf(session, guess.asker));
  if (error instanceof DatabaseError && (await isAnswer(error, guess, whoNow))) {
    return false;
  }
  guess.forget();
  return true;
}

/** `transaction` repeats after a collision (RFC 16 rules 14 to 19). Each try gets an attempt of its own. */
export function makeRecordStore(
  database: Database,
  options: Parameters<typeof readFrom>[1],
): Pick<RecordStore, "answerOf" | "attempt" | "at" | "missing"> & {
  readonly read: ReturnType<typeof readFrom>;
} {
  const begin = savesOf(options, { remove, restore, giveOut, historyOf });
  const guesses = guessesOn(database);
  const { engine } = database;
  const attemptOf = (session: HoldingSession, first: FirstTry | undefined): Attempt => {
    const { workspaceId } = session;
    let locked: LockedRow | undefined;
    // Ends with the try: the next one asks with the roles of its own moment.
    const access = { ...options.access, ruleOf: onceEach(options.access.ruleOf) };
    return {
      at: atOf(session),
      lastTime: {
        roles(asker) {
          const guess = first && guesses.for(workspaceId, asker);
          return guess && [guess.principal];
        },
        async lock(asker, action, named) {
          const guess = guesses.for(workspaceId, asker);
          if (first === undefined || guess === undefined) {
            return false;
          }
          try {
            locked = await lockWithWho({ ...options, access, session, engine }, guess, action, named);
          } catch (error) {
            first.failed = { guess, error };
            throw error;
          }
          return locked !== undefined;
        },
        remember: (asker, found) => guesses.remember(workspaceId, asker, found),
      },
      begin: (head) => begin(session, head, access, locked),
      claimKey: (key, inputHash) => claimKey(session, key, inputHash),
      saveAnswer: (key, answer) => saveAnswer(session, key, answer),
      endJob: (job) => endJob(session, job),
      missing: (named) => missingIn(session, { ...options, access }, named),
      secretCounts: (token, secret) => secretCounts(session, token, secret),
      startJobs: (jobs, newId) => writeJobs(session, newId, jobs, options.jobsNow),
    };
  };
  return {
    answerOf: answersIn(database),
    missing: missingFrom(database, options),
    read: readFrom(database, options),
    attempt(workspaceId, work, signal) {
      const first: FirstTry = {};
      let tried = 0;
      const run = () =>
        database.transaction(
          workspaceId,
          async (plain) => {
            const session = holdingOver(plain);
            // Whatever the code of an action made of it, a transaction that can only end saved nothing (rule 31).
            const attempt = attemptOf(session, tried === 0 ? first : undefined);
            tried += 1;
            const answer = await work(attempt).catch((error: unknown) => {
              throw endOf(session) ?? error;
            });
            const end = endOf(session);
            if (end !== undefined) {
              throw end;
            }
            await session.settle();
            return answer;
          },
          { signal },
        );
      return run().catch(async (error: unknown) => {
        // The error of a later try, or of a later statement, has nothing to do with the roles of last time.
        const { failed } = first;
        const isOfFirst = failed !== undefined && failed.error === error;
        if (!isOfFirst || !(await isOfGuess(database, workspaceId, failed, signal))) {
          throw error;
        }
        return run();
      });
    },
    at: (workspaceId, work) => database.read(workspaceId, (session) => work(atOf(session))),
  };
}
