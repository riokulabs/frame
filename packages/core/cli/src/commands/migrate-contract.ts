// `migrate contract`: the second part of each migration (RFC 26 rules 29 to 33, RFC 19 rules 42 to 51). No older release can use
// the database afterwards, so it asks for the name of the database, and never takes a yes from a setting, a variable or a pipe.
import {
  type AgreedLoss,
  lookAtContract,
  type MigrationProblem,
  type OpenForm,
  type OpenMigration,
} from "@unpublished/database";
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
/** The same for the framework's own tables. */
type Own = {
  form: number;
  version: string;
  isBegun: boolean;
  changes: string[];
  /** What of the app or its people goes for good. */
  losses: string[];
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
  /** The forms of the framework's own tables that were finished, and those that are left. Only if there are any. */
  framework?: { done: number[]; open: Own[] };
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

const shownForm = ({ form, version, isBegun, changes, losses, stopped }: OpenForm): Own => ({
  ...{ form, version, isBegun, changes: [...changes], losses: [...losses] },
  stopped: stopped === undefined ? null : shown(asProblem(stopped)),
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
    `  ${file}${begun(isBegun)}`,
    ...binds.map(({ column, rule }) => `    ${column} ${rules[rule]}`),
    ...fills.map(({ column, records }) => `    ${column} will be filled in ${recordsIn(records)}`),
    ...removes.map((name) => `    ${name} is REMOVED FOR GOOD, with all that is in it`),
    ...notNow(stopped),
  ];
}

const begun = (isBegun: boolean) => (isBegun ? " (begun, and it goes on where it stopped)" : "");
const notNow = (stopped: Shown | null) =>
  stopped === null ? [] : [`    Not now, ${stopped.code}: ${stopped.message}`, `    ${stopped.fix}`];

const formInWords = ({ form, version, isBegun, losses, stopped }: Own): string[] => [
  `  The framework's own tables, form ${form} (version ${version})${begun(isBegun)}`,
  ...losses.map((what) => `    ${what}: REMOVED FOR GOOD`),
  ...notNow(stopped),
];

const question = (target: Target, open: readonly Open[], own: readonly Own[]) =>
  [
    `This finishes in ${target.name}:`,
    ...own.flatMap(formInWords),
    ...open.flatMap(openInWords),
    ...(target.mode.mode === "production" ? ["This database counts as production."] : []),
    "No older release of the app can use this database afterwards, and nothing brings that back.",
    ...(own.length > 0 ? ["No older version of the framework can either."] : []),
    "Type the name of the database to go on: ",
  ].join("\n");

/** Whether somebody named this database. Nothing if they did. */
async function answerOf(
  { options, isPersonThere, agrees, typed }: CommandCall,
  target: Target,
  open: readonly Open[],
  own: readonly Own[],
): Promise<{ readonly refusal: CliProblem } | { readonly agreed: AgreedLoss }> {
  const forms = own.filter(({ losses }) => losses.length > 0).map(({ form }) => form);
  if (options["target"] !== undefined) {
    return { agreed: { by: "target", forms } }; // It was compared before anything else.
  }
  if (!isPersonThere) {
    return { refusal: noYes };
  }
  const losses = own.flatMap((one) => one.losses);
  if (losses.length > 0 && !(await agrees(`This removes for good in ${target.name}: ${losses.join(", ")}.`))) {
    return { refusal: noYes };
  }
  const isNamed = (await typed(question(target, open, own))) === target.name;
  return isNamed ? { agreed: { by: "terminal", forms } } : { refusal: wrongTarget("terminal") };
}

/** The first one has the reason why the run left it. */
const leftOf = <T extends { readonly stopped: Shown | null }>(
  left: readonly T[],
  stopped: MigrationProblem | undefined,
): T[] =>
  left.map((one, at) => (at === 0 && stopped !== undefined ? { ...one, stopped: shown(asProblem(stopped)) } : one));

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
  const own = looked.framework.map(shownForm);
  const production = target.mode.mode === "production";
  const result: Contracted = {
    ...{ isTried, target: isTried && call.isPersonThere ? target.name : null, done: [], open, isRunning, production },
    ...(own.length > 0 && { framework: { done: [], open: own } }),
  };
  const next = [looked.framework[0], looked.open[0]].filter((one) => one !== undefined);
  if (isTried || next.length === 0) {
    return { ok: true, result, problems: [] } satisfies CliAnswer<Contracted>;
  }
  // Nobody is asked for a yes to something that cannot be done.
  const reasons = next.flatMap(({ stopped }) => stopped ?? []);
  if (isRunning || reasons.length === next.length) {
    return failed(isRunning ? [busy] : reasons, result);
  }
  const answer = await answerOf(call, target, open, own);
  if ("refusal" in answer) {
    return failed<Contracted>([answer.refusal]);
  }
  const warning = warningTo(call);
  const run = warning.run((options) => contractApp({ ...options, agreed: answer.agreed }));
  const outcome = await runAt(core, history, run);
  if (!outcome.ok) {
    return failed<Contracted>(ofRun(outcome.problems));
  }
  const done = outcome.done.map(fileOf);
  const doneForms = (outcome.framework ?? []).map(({ form }) => form);
  const framework = {
    done: doneForms,
    open: leftOf(
      own.filter(({ form }) => !doneForms.includes(form)),
      outcome.frameworkStopped,
    ),
  };
  const left = leftOf(
    open.filter(({ file }) => !done.includes(file)),
    outcome.stopped,
  );
  return {
    ok: true,
    result: { ...result, done, open: left, ...(own.length > 0 && { framework }), ...warning.between },
    problems: [],
  } satisfies CliAnswer<Contracted>;
}

export const migrateContract: Command<Contracted> = {
  name: "migrate contract",
  usesDatabase: true,
  about: [
    "Finish the migrations in the database, once no older release of the app runs any more",
    "New rules become binding, and what was taken out of the app is removed for good. No older release can use the database",
    "afterwards. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app",
    "names. This version cannot remove something yet: such a migration stays as it is, also its new rules, and it says so.",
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
  inWords({ isTried, target, done, open, framework = { done: [], open: [] }, isRunning, production }, ok) {
    if (!ok) {
      return []; // The problem says it.
    }
    if (production === null) {
      return ["The app has no migration, so no database was asked."];
    }
    const where = target === null ? "" : ` in ${target}`;
    const finished = [
      ...framework.done.map((form) => `  The framework's own tables, form ${form}`),
      ...done.map((file) => `  ${file}`),
    ];
    const left = [...framework.open.flatMap(formInWords), ...open.flatMap(openInWords)];
    return [
      ...(finished.length === 0 ? [] : ["Finished:", ...finished]),
      ...(finished.length + left.length === 0 ? [`Nothing to do${where}: every migration is finished.`] : []),
      ...(left.length === 0 ? [] : [isTried ? `This would be finished${where}:` : "Not finished:"]),
      ...left,
      ...(isTried && left.length > 0 ? ["No older release of the app can use the database afterwards."] : []),
      ...(isRunning ? ["Another run is changing this database now."] : []),
      ...(isTried ? ["Nothing was changed."] : []),
      ...(isTried && target === null ? ["Run it in a terminal to see the name of the database."] : []),
      ...(production ? ["This database counts as production."] : []),
    ];
  },
};
