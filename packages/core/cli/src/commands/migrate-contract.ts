// `migrate contract`: the second part of each migration (RFC 26 rules 29 to 33, RFC 19 rules 42 to 51). No older release can use
// the database afterwards, so it asks for the name of the database, and never takes a yes from a setting, a variable or a pipe.
import { lookAtContract, type MigrationProblem, type OpenMigration } from "@unpublished/database";
import { contractApp } from "@unpublished/runtime";
import { asProblem, type CliAnswer, type CliProblem, failed, type Shown, shown } from "../answer.ts";
import { finishedOf, type ProgramBetween, runAt, warningTo } from "../migrations.ts";
import type { Command, CommandCall } from "../options.ts";
import { type Target, targetOfApp } from "../target.ts";

type Open = {
  /** From the folder of the app. */
  file: string;
  /** A run was stopped in the middle of it, and this one goes on there. */
  isBegun: boolean;
  binds: { column: string; rule: string }[];
  removes: string[];
  fills: { column: string; records: number }[];
  /** Why it cannot be finished now. */
  stopped: Shown | null;
};
type Contracted = {
  /** Only looked at: nothing was changed. */
  isTried: boolean;
  /** With `--try` and a person. Whoever has only a program does not hear it. */
  target: string | null;
  done: string[];
  /** What is left, the oldest first. */
  open: Open[];
  /** Another run is changing the database. */
  isRunning: boolean;
  /** Whether the database counts as one for production. `null` if none was asked. */
  production: boolean | null;
} & ProgramBetween;

const fileOf = (name: string) => `migrations/${name}.json`;
const shownOpen = ({ name, isBegun, binds, removes, fills, stopped }: OpenMigration): Open => ({
  ...{ file: fileOf(name), isBegun, binds: binds.map((one) => ({ ...one })), removes: [...removes] },
  ...{ fills: fills.map((one) => ({ ...one })), stopped: stopped === undefined ? null : shown(asProblem(stopped)) },
});

const noYes: CliProblem = {
  ...{ code: "cli.missing_value", where: ["command line"] },
  message: "Nobody said yes, so nothing was changed.",
  fix: 'run it in a terminal and type the name of the database, or write "--target=" and that name, such as "desk@localhost:5432". "--try" shows what it would do.',
};
const wrongTarget = (where: string): CliProblem => ({
  ...{ code: "cli.wrong_target", where: [where] },
  message: "This is not the name of the database of this app.",
  fix: "look which database the settings name. Nothing was changed.",
});
const busy: CliProblem = {
  ...{ code: "cli.busy", where: [] },
  message: "Another run is changing this database.",
  fix: "wait until it has ended. If it was killed, start again after a minute.",
};

/** The same as `migrate expand` and `database reset` would say. */
const ofRun = (problems: readonly (MigrationProblem | CliProblem)[]) =>
  problems.map((problem) => (problem.code === "migration.running" ? busy : problem));

const rules: Readonly<Record<string, string>> = {
  required: "becomes required",
  unique: "becomes unique",
  linked: "has to point to a record",
  "given-out": "never gives out more than there is",
};
const recordsIn = (count: number) => `${count} ${count === 1 ? "record" : "records"}`;

function openInWords({ file, isBegun, binds, removes, fills, stopped }: Open): string[] {
  return [
    `  ${file}${isBegun ? " (begun, and it goes on where it stopped)" : ""}`,
    ...binds.map(({ column, rule }) => `    ${column} ${rules[rule]}`),
    ...fills.map(({ column, records }) => `    ${column} will be filled in ${recordsIn(records)}`),
    ...removes.map((name) => `    ${name} is REMOVED FOR GOOD, with all that is in it`),
    ...(stopped === null ? [] : [`    Not now, ${stopped.code}: ${stopped.message}`, `    ${stopped.fix}`]),
  ];
}

const question = (target: Target, open: readonly Open[]) =>
  [
    `This finishes in ${target.name}:`,
    ...open.flatMap(openInWords),
    ...(target.mode.mode === "production" ? ["This database counts as production."] : []),
    "No older release of the app can use this database afterwards, and nothing brings that back.",
    "Type the name of the database to go on: ",
  ].join("\n");

/** Whether somebody named this database. Nothing if they did. */
async function refusalOf(
  { options, isPersonThere, typed }: CommandCall,
  target: Target,
  open: readonly Open[],
): Promise<CliProblem | undefined> {
  if (options["target"] !== undefined) {
    return undefined; // It was compared before anything else.
  }
  if (!isPersonThere) {
    return noYes;
  }
  return (await typed(question(target, open))) === target.name ? undefined : wrongTarget("terminal");
}

async function contractAt(call: CommandCall, target: Target, history: Parameters<typeof runAt>[1]) {
  const connection = await target.connect();
  if (!connection.ok) {
    return failed<Contracted>(connection.problems);
  }
  const { core } = connection;
  const looked = await runAt(core, history, lookAtContract);
  if (!looked.ok) {
    return failed<Contracted>(ofRun(looked.problems));
  }
  const isTried = call.options["try"] === true;
  const { isRunning } = looked;
  const open = looked.open.map(shownOpen);
  const production = target.mode.mode === "production";
  const result: Contracted = {
    ...{ isTried, target: isTried && call.isPersonThere ? target.name : null, done: [], open, isRunning, production },
  };
  const [next] = looked.open;
  if (isTried || next === undefined) {
    return { ok: true, result, problems: [] } satisfies CliAnswer<Contracted>;
  }
  // Nobody is asked for a yes to something that cannot be done.
  if (isRunning || next.stopped !== undefined) {
    return failed([isRunning ? busy : (next.stopped ?? busy)], result);
  }
  const refusal = await refusalOf(call, target, open);
  if (refusal !== undefined) {
    return failed<Contracted>([refusal]);
  }
  const warning = warningTo(call);
  const outcome = await runAt(core, history, warning.run(contractApp));
  if (!outcome.ok) {
    return failed<Contracted>(ofRun(outcome.problems));
  }
  const done = outcome.done.map(fileOf);
  const { stopped } = outcome;
  const left = open
    .filter(({ file }) => !done.includes(file))
    .map((one, at) => (at === 0 && stopped !== undefined ? { ...one, stopped: shown(asProblem(stopped)) } : one));
  return {
    ok: true,
    result: { ...result, done, open: left, ...warning.between },
    problems: [],
  } satisfies CliAnswer<Contracted>;
}

export const migrateContract: Command<Contracted> = {
  name: "migrate contract",
  about: [
    "Finish the migrations in the database, once no older release of the app runs any more",
    "New rules become binding, and what was taken out of the app is removed for good. No older release can use the database",
    "afterwards. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app",
    "names. This version cannot make a rule binding or remove something yet: such a migration stays as it is, and it says so.",
  ],
  options: {
    try: { type: "boolean", help: "Show what it would do and what stands in its way. It changes nothing" },
    target: { type: "string", help: "The name of the database, without a person, as desk@localhost:5432" },
  },
  async run(call) {
    const { folder, options, isPersonThere } = call;
    const { target: named } = options;
    if (options["try"] !== true && named === undefined && !isPersonThere) {
      return failed([noYes]); // Before the app is read or the database is asked.
    }
    const past = await finishedOf(folder);
    if (!past.ok) {
      return failed(past.problems);
    }
    const read = await targetOfApp(folder, { forMigrations: true });
    if (!read.ok) {
      return failed(read.problems);
    }
    if (named !== undefined && named !== read.target.name) {
      return failed([wrongTarget("command line: --target")]);
    }
    if (past.history.finished.length === 0) {
      const none = { target: null, done: [], open: [], isRunning: false, production: null };
      return { ok: true, result: { isTried: options["try"] === true, ...none }, problems: [] };
    }
    return contractAt(call, read.target, past.history);
  },
  inWords({ isTried, target, done, open, isRunning, production }, ok) {
    if (!ok) {
      return []; // The problem says it.
    }
    if (production === null) {
      return ["The app has no migration, so no database was asked."];
    }
    const where = target === null ? "" : ` in ${target}`;
    return [
      ...(done.length === 0 ? [] : ["Finished:", ...done.map((file) => `  ${file}`)]),
      ...(done.length + open.length === 0 ? [`Nothing to do${where}: every migration is finished.`] : []),
      ...(open.length === 0 ? [] : [isTried ? `This would be finished${where}:` : "Not finished:"]),
      ...open.flatMap(openInWords),
      ...(isTried && open.length > 0 ? ["No older release of the app can use the database afterwards."] : []),
      ...(isRunning ? ["Another run is changing this database now."] : []),
      ...(isTried ? ["Nothing was changed."] : []),
      ...(isTried && target === null ? ["Run it in a terminal to see the name of the database."] : []),
      ...(production ? ["This database counts as production."] : []),
    ];
  },
};
