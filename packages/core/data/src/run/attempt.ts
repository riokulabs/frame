// Runs the functions of `actions` in the database, and never gives them the database itself (RFC 24 rule 51).
import { onceEach } from "@unpublished/access";
import type { Database, Session } from "@unpublished/database";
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
  type RecordStore,
  saveAnswer,
  savesOf,
  secretCounts,
  writeJobs,
} from "../save/save.ts";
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

/** `transaction` repeats after a collision (RFC 16 rules 14 to 19). Each try gets an attempt of its own. */
export function makeRecordStore(
  database: Database,
  options: Parameters<typeof readFrom>[1],
): Pick<RecordStore, "answerOf" | "attempt" | "at" | "missing"> & {
  readonly read: ReturnType<typeof readFrom>;
} {
  const begin = savesOf(options, { remove, restore, giveOut, historyOf });
  const attemptOf = (session: HoldingSession): Attempt => {
    // Ends with the try: the next one asks with the roles of its own moment.
    const access = { ...options.access, ruleOf: onceEach(options.access.ruleOf) };
    return {
      at: atOf(session),
      begin: (head) => begin(session, head, access),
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
    attempt: (workspaceId, work, signal) =>
      database.transaction(
        workspaceId,
        async (plain) => {
          const session = holdingOver(plain);
          // Whatever the code of an action made of it, a transaction that can only end saved nothing (rule 31).
          const answer = await work(attemptOf(session)).catch((error: unknown) => {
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
      ),
    at: (workspaceId, work) => database.read(workspaceId, (session) => work(atOf(session))),
  };
}
