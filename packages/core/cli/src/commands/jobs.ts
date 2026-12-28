// `jobs` and `jobs retry`: the jobs that have failed for good, starting them again once their cause is repaired, and what has
// become of the work at fixed times.
import { safeText } from "@unpublished/contracts";
import {
  type Database,
  type DatabaseOptions,
  type DirectoryRow,
  type FailedJobs,
  failedJobsOf,
  fitsWhole,
  type History,
  listFits,
  openDatabase,
  openDirectory,
  type RunState,
  readHistory,
  type ScheduleShown,
  type SchedulesShown,
  schedulesIn,
  whileCommandRuns,
} from "@unpublished/database";
import { quoted } from "@unpublished/kernel";
import { addressOf } from "@unpublished/runtime";
import { type CliAnswer, type CliProblem, failed } from "../answer.ts";
import { appProblem } from "../database-problem.ts";
import type { Command, CommandCall } from "../options.ts";
import { program } from "../program.ts";
import { targetOfApp } from "../target.ts";

/** Never its input or whoever caused it: both can be personal. */
type Failed = {
  id: string;
  name: string;
  workspace: { id: string; name: string | null };
  code: string | null;
  reason: string | null;
  since: string;
};
type Listed = { failed: Failed[]; more: boolean };
/** Of each company: how the last run stands, and what is late. */
type Scheduled = {
  schedules: (Omit<{ [Name in keyof ScheduleShown]: ScheduleShown[Name] }, "workspaceId"> &
    Pick<Failed, "workspace">)[];
  notShown: number;
};
type Started = { started: number };

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const allNames = `"${program} jobs" lists what has failed.`;

const problem = (code: string, at: string, message: string, fix: string): CliProblem => ({
  ...{ code, where: [`command line${at}`], message, fix },
});

interface Only {
  readonly name?: string | undefined;
  readonly workspaceId?: string | undefined;
}
interface Open {
  readonly jobs: FailedJobs;
  readonly schedules: (only: Only) => Promise<SchedulesShown>;
  readonly workspaces: () => Promise<readonly DirectoryRow[]>;
}

interface Address {
  readonly records: DatabaseOptions;
  readonly list: DatabaseOptions | undefined;
  readonly history: History;
}
async function inDatabase<Result extends Listed | Scheduled | Started>(
  database: Database,
  { records, list, history }: Address,
  work: (open: Open) => Promise<CliAnswer<Result>>,
): Promise<CliAnswer<Result>> {
  const unfit = (await listFits(database, list)) ?? (await fitsWhole(database, history));
  if (unfit !== undefined) {
    return failed([unfit]);
  }
  const workspaces = async () => {
    const directory = await openDirectory(list ?? { ...records, max: 1 });
    return directory.list().finally(directory.close);
  };
  const ended = await whileCommandRuns(database, { command: "jobs", history }, () =>
    work({ jobs: failedJobsOf(database), schedules: (only) => schedulesIn(database, only), workspaces }),
  );
  return "problem" in ended ? failed([ended.problem]) : ended.value;
}

/** Opens the database of the app for `work`, if its tables fit this release. It runs no code of the app. */
async function withJobs<Result extends Listed | Scheduled | Started>(
  folder: string,
  work: (open: Open) => Promise<CliAnswer<Result>>,
): Promise<CliAnswer<Result>> {
  const read = await targetOfApp(folder);
  const past = read.ok ? await readHistory(folder) : undefined;
  if (!read.ok || !past?.ok) {
    return failed(read.ok ? (past?.ok === false ? past.problems : []) : read.problems);
  }
  const connection = await read.target.connect();
  if (!connection.ok) {
    return failed(connection.problems);
  }
  const address = addressOf(connection.core, false);
  if (address === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const { controlName, ...records } = address;
  const list = controlName === undefined ? undefined : { ...records, name: controlName, max: 1 };
  let database: Database | undefined;
  try {
    database = await openDatabase({ ...records, max: 1 });
    return await inDatabase(database, { records, list, history: past.history }, work);
  } catch (error) {
    return failed([appProblem(error, "Then run this again.")]);
  } finally {
    await database?.close();
  }
}

async function listed(open: Open, { options }: CommandCall): Promise<CliAnswer<Listed | Scheduled>> {
  const { jobs, schedules, workspaces } = open;
  const { name, workspace } = options as { readonly name?: string; readonly workspace?: string };
  const rows = await workspaces();
  // Also one that is suspended: its jobs are there.
  const [only] = rows.filter((row) => row.id === workspace || row.name === workspace);
  if (workspace !== undefined && only === undefined) {
    const fix = 'look at the name. Without "--workspace", all of them are listed.';
    return failed([
      problem("workspace.not_found", ": --workspace", `The app has no workspace ${quoted(workspace)}.`, fix),
    ]);
  }
  const names = new Map(rows.map((row) => [row.id, row.name]));
  const workspaceOf = (workspaceId: string) => ({ id: workspaceId, name: names.get(workspaceId) ?? null });
  if (options["schedules"] === true) {
    const shown = await schedules({ name, workspaceId: only?.id });
    if (name !== undefined && shown.schedules.length === 0) {
      const message = `No work at fixed times is named ${quoted(name)}${only === undefined ? "" : " in this workspace"}.`;
      return failed([
        problem("job.not_found", ": --name", message, 'look at the name. Without "--name", all is listed.'),
      ]);
    }
    const all = shown.schedules.map(({ workspaceId, ...one }) => ({ ...one, workspace: workspaceOf(workspaceId) }));
    return { ok: true, result: { schedules: all, notShown: shown.notShown }, problems: [] };
  }
  const found = await jobs.list({ name, workspaceId: only?.id });
  const all = found.jobs.map(({ workspaceId, ...job }) => ({
    ...job,
    workspace: workspaceOf(workspaceId),
  }));
  return { ok: true, result: { failed: all, more: found.more }, problems: [] };
}

const whatItDoes = {
  waiting: "waits for its turn",
  later: "is due later",
  running: "runs",
  parked: "waits for a release of the app that has it",
};

/** Of work at fixed times, two runs never go on beside each other. */
const otherRun = (at: string) =>
  problem(
    "job.other_run",
    at,
    "This is work at fixed times, and another run of it waits or goes on. Nothing was changed.",
    "wait until that one is over. If it fails too, start it in place of this one.",
  );

async function retried({ jobs }: Open, { word, options }: CommandCall): Promise<CliAnswer<Started>> {
  const { name } = options as { readonly name?: string };
  if (name !== undefined) {
    const { started, others } = await jobs.retryNamed(name);
    if (started === 0 && others > 0) {
      return failed([otherRun(": --name")]);
    }
    return started > 0
      ? { ok: true, result: { started }, problems: [] }
      : failed([
          problem(
            "job.not_failed",
            ": --name",
            `No job named ${quoted(name)} has failed.`,
            `look at the name. ${allNames}`,
          ),
        ]);
  }
  const state = await jobs.retry(String(word).toLowerCase());
  if (state === "started") {
    return { ok: true, result: { started: 1 }, problems: [] };
  }
  if (state === "other") {
    return failed([otherRun("")]);
  }
  return failed([
    state === undefined
      ? problem("job.not_found", "", "There is no job with this ID. One that came to its end is gone.", allNames)
      : problem(
          "job.not_failed",
          "",
          `This job has not failed: it ${whatItDoes[state]}. Nothing was changed.`,
          allNames,
        ),
  ]);
}

/** What is wrong with what was typed. */
function mistakeIn({ word, options }: CommandCall): CliProblem | undefined {
  const { name } = options;
  if (word === undefined && name === undefined) {
    const message = "This command has to know which job to start again.";
    return problem(
      "cli.missing_value",
      "",
      message,
      `write its ID, or "--name=" and a name for all of it. ${allNames}`,
    );
  }
  if (word !== undefined && name !== undefined) {
    return problem("cli.invalid_value", "", "An ID and a name are given.", "give only one of them.");
  }
  return word === undefined || id.test(word)
    ? undefined
    : problem("cli.invalid_value", "", "What is given is no ID of a job.", `copy the whole ID. ${allNames}`);
}

const safety = [
  "It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names.",
];

const howItStands: Readonly<Record<RunState, string>> = {
  none: "no run yet",
  waits: "waits",
  "goes on": "goes on",
  "tries again": "is tried again",
  "started again": "was started again",
  "unknown here": "waits for a release of the app that has it",
  done: "done",
  failed: "failed",
};

function schedulesInWords({ schedules, notShown }: Scheduled): string[] {
  if (schedules.length === 0) {
    return ["The app has no work at fixed times."];
  }
  const lines = schedules.map(({ name, workspace, run, code, lastDue, began, leftOut, next, lateSince }) =>
    [
      ...[name, workspace.name ?? workspace.id],
      ...(lateSince === null ? [] : [`LATE since ${lateSince}`]),
      `${howItStands[run]}${code === null ? "" : `: ${code}`}`,
      ...(lastDue === null ? [] : [`last due ${lastDue}`]),
      ...(began === null ? [] : [`began ${began}`]),
      ...(leftOut === 0 ? [] : [`left out ${leftOut}, the last one ${lastDue}`]),
      next === null ? "no longer in the app" : `next ${next}`,
    ]
      .map(safeText)
      .join("  "),
  );
  return notShown === 0 ? lines : [...lines, `${notShown} more are not shown. "--name" and "--workspace" narrow them.`];
}

export const jobs: Command<Listed | Scheduled> = {
  name: "jobs",
  usesDatabase: true,
  about: [
    "List the jobs that have failed for good, the newest first, 100 at most",
    "It shows the ID, the name, the workspace, the code of the error and when that was. Of a job that gave up, it shows the",
    "text that stands in its code for that, and never what a job was given.",
    ...safety,
  ],
  options: {
    name: { type: "string", help: "Only jobs of this name, such as invoice.sendReceipt" },
    workspace: { type: "string", help: "Only those of this workspace, by its name or ID" },
    schedules: { type: "boolean", help: "In place of them, the work at fixed times: what is late, failed or left out" },
  },
  run: (call) => withJobs(call.folder, (open) => listed(open, call)),
  inWords(result) {
    if ("schedules" in result) {
      return schedulesInWords(result);
    }
    const { failed: all, more } = result;
    if (all.length === 0) {
      return ["No job has failed."];
    }
    const lines = all.map(({ id, name, workspace, code, reason, since }) =>
      [since, id, name, workspace.name ?? workspace.id, code ?? "no code", ...(reason === null ? [] : [reason])]
        .map(safeText)
        .join("  "),
    );
    return [
      ...lines,
      ...(more ? ['There are more. "--name" and "--workspace" narrow them.'] : []),
      `To start one again: "${program} jobs retry" and its ID.`,
    ];
  },
};

export const jobsRetry: Command<Started> = {
  name: "jobs retry",
  usesDatabase: true,
  word: "id",
  about: [
    "Start a job again that has failed for good, or all of one name",
    "Repair its cause first. It has all its tries again, runs for whom it ran before, with the rights of now, and keeps its ID,",
    "so another server that was asked with this ID still notices a repeat. A job that has not failed is left alone.",
    ...safety,
  ],
  options: { name: { type: "string", help: "All that have failed of this name, in place of one ID" } },
  async run(call) {
    const mistake = mistakeIn(call);
    return mistake === undefined ? withJobs(call.folder, (open) => retried(open, call)) : failed([mistake]);
  },
  inWords: ({ started }) => [started === 1 ? "Started 1 job again." : `Started ${started} jobs again.`],
};
