// `state`: whether all is well with an app that runs in this folder (RFC 30 rules 46 to 49). It runs no code of the app or a
// plugin, so it also answers when the app does not start.
import type { LoadProblem } from "@unpublished/contracts";
import { DatabaseError, hasNoRights, noRights, openDatabase } from "@unpublished/database";
import { addressOf, askProcesses } from "@unpublished/runtime";
import { failed, fixOf } from "../answer.ts";
import { appProblem } from "../database-problem.ts";
import type { Command } from "../options.ts";
import { type Shown, stateIn, stateInWords } from "../state-of-app.ts";
import { type Target, targetOfApp } from "../target.ts";

type States = {
  /** One for each process. Without any, the one that the command found out itself. */
  states: Shown[];
  /** `false`: whether an app runs here could not be found out. */
  couldAsk: boolean;
};

const unknown = { status: "unknown" } as const;

/** Whether the databases can be reached. What an app alone knows stays unknown. */
async function lookItself(target: Target): Promise<Shown | { readonly problems: readonly LoadProblem[] }> {
  const connection = await target.connect();
  if (!connection.ok) {
    return connection;
  }
  const address = addressOf(connection.core, false);
  if (address === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const { controlName, ...records } = address;
  const others = { jobs: unknown, log: unknown, numbers: unknown };
  const { engine } = target;
  try {
    for (const name of [records.name, ...(controlName === undefined ? [] : [controlName])]) {
      const database = await openDatabase({ ...records, name, max: 1 });
      await database.close();
    }
    return { ...unknown, database: { status: "ok", engine }, ...others };
  } catch (error) {
    if (!(error instanceof DatabaseError)) {
      throw error;
    }
    const problem = appProblem(error, "Then ask again.");
    // The state shows no message, so the fix has to name both reasons.
    const fix = hasNoRights(error) ? `${fixOf(problem)} ${noRights.otherReason}` : problem.fix;
    return { status: "problem", database: { status: "problem", engine, code: problem.code, fix }, ...others };
  }
}

export const state: Command<States> = {
  name: "state",
  about: [
    "Say whether all is well with the app that runs in this folder: its database, its jobs and its log",
    "It asks each process of the app. If none runs, it looks at the database itself. It runs no code of the app or a plugin,",
    "but then it sends the password of the database to the host that the app names. The exit code is 0 only if all is well.",
  ],
  options: {},
  async run({ folder }) {
    const asked = await askProcesses(folder);
    const states = (asked ?? []).map(({ socket, said }): Shown => {
      const known = said === undefined ? undefined : stateIn(said);
      return known === undefined ? { ...unknown, socket } : { ...known, socket };
    });
    if (states.length === 0) {
      const read = await targetOfApp(folder);
      if (!read.ok) {
        return failed(read.problems);
      }
      const own = await lookItself(read.target);
      if ("problems" in own) {
        return failed(own.problems);
      }
      states.push(own);
    }
    const isWell = states.every(({ status }) => status === "ok");
    return { ok: isWell, result: { states, couldAsk: asked !== undefined }, problems: [] };
  },
  inWords: ({ states, couldAsk }) => [
    ...(couldAsk
      ? []
      : ["An app that runs here could not be asked: .run in its folder cannot be used, or its path is too long."]),
    ...states.flatMap((one) => stateInWords(one, couldAsk)),
    "Not looked at: what a saved change survives.",
  ],
};
