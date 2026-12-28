// Contracting begins only when nobody needs any more what was there before (RFC 19 rules 42 to 46 and 50).
import { setTimeout as sleep } from "node:timers/promises";
import { safeText } from "@unpublished/contracts";
import type { Engine } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { bindingTask } from "./bind.ts";
import {
  type Carried,
  carryOut,
  type Finished,
  hashOf,
  type LongTask,
  lineOf,
  type Run,
  writeAs,
} from "./carry-out.ts";
import { allStepsOf, cannotFill, hasRunCode, tablesAfter, walkOf } from "./change-tables.ts";
import type { RecordWork } from "./fill.ts";
import { type Find, findRecords } from "./find-records.ts";
import { releasesInUse, removeSilent, silentProcesses } from "./fits.ts";
import { dropContracting, isOnlyChecking, type Line, namesOnServer, type Query, readJournal } from "./journal.ts";
import { RunStopped } from "./lease.ts";
import type { Step } from "./steps.ts";
import { type SortedSteps, stepsThatHold } from "./still-holds.ts";
import { giveBack, refuseGivenOutTwice } from "./taken.ts";

type Means = Omit<Run, "lines" | "names"> & { readonly work: RecordWork | undefined };
type One = Finished[number];
interface Open {
  readonly one: One;
  readonly steps: readonly Step[];
  readonly leftOut: readonly Step[];
  readonly fills: readonly LongTask[];
  /** What only the older release counted with. */
  readonly givesBack: readonly LongTask[];
  readonly finds: readonly Find[];
  readonly unsupported?: MigrationProblem;
}

const stop = (problem: MigrationProblem) => new RunStopped(problem);
const fileOf = ({ name }: One) => ({ file: `migrations/${name}.json` });

/** Those that were expanded and not contracted, the oldest first, up to the one that has to wait (rule 42). */
export async function contractAll(
  means: Means,
  finished: Finished,
  lines: Run["lines"],
): Promise<{ readonly done: readonly string[]; readonly stopped?: MigrationProblem }> {
  // All of them before the first step of the first one.
  const open = openIn(finished, lines).map((one) => openOf(means, finished, lines, one));
  const done: string[] = [];
  for (const each of open) {
    means.signal?.throwIfAborted();
    try {
      await contractOne(means, finished, each);
    } catch (error) {
      if (!(error instanceof RunStopped)) {
        throw error;
      }
      return { done, stopped: error.problem };
    }
    done.push(each.one.name);
  }
  return { done };
}

/** The steps that still hold beside the later migrations that have begun. */
export function contractingOf(engine: Engine, finished: Finished, lines: Run["lines"], one: One): SortedSteps {
  const begun = new Set(lines.filter(({ part }) => part === "expand").map(({ migration }) => migration));
  const later = finished.slice(finished.indexOf(one) + 1).filter(({ migration }) => begun.has(hashOf(migration)));
  return stepsThatHold(
    allStepsOf(engine, finished, one).contract,
    later.map((other) => tablesAfter(engine, finished, other)),
  );
}

/** Those that were expanded and not contracted, the oldest first. */
export function openIn(finished: Finished, lines: Run["lines"]): Finished {
  const ended = (part: Line["part"]) =>
    new Set(
      lines
        .filter((line) => line.part === part && line.step === "end" && line.isFinished)
        .map((line) => line.migration),
    );
  const [expanded, contracted] = [ended("expand"), ended("contract")];
  return finished.filter(({ migration }) => expanded.has(hashOf(migration)) && !contracted.has(hashOf(migration)));
}

/**
 * Why this version cannot contract it, although nothing else stands in the way. What removes something is seen in the steps, and never
 * in what the file says about itself. Then no rule becomes binding either: nobody could go back, and nobody could end it.
 */
export function unsupportedIn(
  one: One,
  steps: readonly Step[],
  lines: Run["lines"],
): MigrationProblem | undefined {
  if (hasRunCode(lines, one)) {
    return codeUnsupported(one);
  }
  const first = steps.find((step) => step.kind === "forget" || (step.kind === "sql" && step.removal !== undefined));
  return (
    first && {
      code: "migration.unsupported_change",
      message: "This version of the framework cannot remove something yet, and this migration does.",
      where: [fileOf(one), { place: first.name }],
      fix: "Leave the migration as it is, expanded, and contract it with a version that can do it.",
    }
  );
}

/** Before anything becomes binding, the code has to work out once more what the older release has changed since. */
const codeUnsupported = (one: One): MigrationProblem => ({
  code: "migration.unsupported_change",
  message: "This version of the framework cannot contract a migration with code yet.",
  where: [fileOf(one)],
  fix: "Leave the migration as it is, expanded, and contract it with a version that can do it.",
});

function openOf({ engine, waits, work }: Means, finished: Finished, lines: Run["lines"], one: One): Open {
  const { kept: steps, leftOut } = contractingOf(engine, finished, lines, one);
  const fills = steps.flatMap((step): LongTask[] => {
    if (step.kind !== "fill" && step.kind !== "take") {
      return [];
    }
    if (work === undefined) {
      throw cannotFill(one, step);
    }
    return [{ name: step.name, walk: walkOf({ engine, waits }, step, work, one) }];
  });
  const count: LongTask = {
    name: "find-given-out",
    walk: (turn) => refuseGivenOutTwice(turn, engine, work, one, tablesAfter(engine, finished, one)),
  };
  const unsupported = unsupportedIn(one, steps, lines);
  return {
    ...{ one, steps, leftOut, finds: steps.filter((step) => step.kind === "find") },
    fills: steps.some(({ kind }) => kind === "take") ? [...fills, count] : fills,
    givesBack: steps.flatMap((step) =>
      step.kind === "give-back" ? [{ name: step.name, walk: giveBack(engine, step) }] : [],
    ),
    ...(unsupported && { unsupported }),
  };
}

async function contractOne(
  means: Means,
  finished: Finished,
  { one, steps, leftOut, fills, finds, givesBack, unsupported }: Open,
): Promise<void> {
  const { lease, engine } = means;
  // What a run left that was killed while it only checked. Its filling is done again: the older release went on since.
  const isBegun = !(await takeBack(means, one));
  const run: Run = {
    ...means,
    ...(await lease.hold(async (query) => ({
      lines: await readJournal(query),
      names: await namesOnServer(query, engine),
    }))),
  };
  try {
    if (!isBegun) {
      await lease.hold((query) => refuseInUse(query, engine, finished, one));
      await lease.hold((query) => refuseTooEarly(query, engine, one));
      await watchSilent(means, finished, one);
      await writeAs(run, [lineOf(one, "contract", "begin")]);
      // Again: a process that came in between did not see the beginning, and so is seen here (rule 39).
      await lease.hold((query) => refuseInUse(query, engine, finished, one));
    }
    await carryOut(run, one, "contract", [...fills, findRecords(one, finds)]);
    if (unsupported !== undefined) {
      throw stop(unsupported);
    }
    const binding = steps.filter((step) => step.kind === "sql").map((step) => bindingTask(run, one, step, steps));
    await carryOut(run, one, "contract", [...binding, ...givesBack]);
    const passedOver = leftOut.map(({ name }) => lineOf(one, "contract", `left-out ${name}`));
    await writeAs(run, [...passedOver, lineOf(one, "contract", "end")]);
  } catch (error) {
    // If this fails too, `fits` does not count the beginning once the lease is over.
    await takeBack(means, one).catch(() => {});
    throw error;
  }
}

/** Rule 45, or rule 46 when it answers false: something was done that the older release would notice. */
const takeBack = ({ lease, engine }: Means, { migration }: One): Promise<boolean> =>
  lease.hold(async (query) => {
    const lines = (await readJournal(query)).filter(
      (line) => line.part === "contract" && line.migration === hashOf(migration),
    );
    if (!lines.every(isOnlyChecking)) {
      return false;
    }
    if (lines.length > 0) {
      await dropContracting(query, engine, hashOf(migration));
    }
    return true;
  });

/**
 * After an outage of the database every process is silent, and may live all the same. So one with an older release counts
 * as gone only when it stayed silent while this run was watching. One that stops takes its row away, so nobody waits for it.
 */
async function watchSilent({ lease, engine, waits, signal }: Means, finished: Finished, one: One): Promise<void> {
  const isOld = isOlderThan(finished, one);
  let watched: readonly string[] = [];
  for (;;) {
    const silent = await lease.hold(async (query) => {
      await refuseInUse(query, engine, finished, one);
      for (const id of watched) {
        await removeSilent(query, engine, id);
      }
      return (await silentProcesses(query, engine)).filter(({ release }) => isOld(release));
    });
    if (silent.length === 0) {
      return;
    }
    watched = silent.map(({ id }) => id);
    await sleep(waits.silentMs, undefined, signal === undefined ? {} : { signal }).catch(() => {});
    signal?.throwIfAborted();
  }
}

/** A release that is in no file counts as one that does not have this migration (rule 43). */
function isOlderThan(finished: Finished, one: One): (release: string) => boolean {
  const fresh = new Set(finished.slice(finished.indexOf(one)).map(({ migration }) => hashOf(migration)));
  return (release) => !fresh.has(release);
}

/** An error names this many releases at most. */
const most = 20;

export async function refuseInUse(query: Query, engine: Engine, finished: Finished, one: One): Promise<void> {
  const old = [...(await releasesInUse(query, engine))].filter(isOlderThan(finished, one));
  if (old.length > 0) {
    const nameOf = (release: string) =>
      finished.find(({ migration }) => hashOf(migration) === release)?.name ?? safeText(release);
    throw stop({
      code: "migration.still_in_use",
      message: `A process still uses a release that does not have the migration ${one.name}.`,
      where: [fileOf(one), ...old.slice(0, most).map((release) => ({ place: `release ${nameOf(release)}` }))],
      fix: "Stop the processes of these releases. One that was killed counts for a minute more.",
    });
  }
}

// The clock is that of the database (rule 44).
const youngest = {
  postgres: `SELECT to_char(finished_at + interval '24 hours', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS until
    FROM sys_migration WHERE migration = $1 AND part = 'expand' AND step = 'end'
    AND finished_at > clock_timestamp() - interval '24 hours'`,
  mariadb: `SELECT CONCAT(LEFT(DATE_FORMAT(finished_at + INTERVAL 24 HOUR, '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z') AS until
    FROM sys_migration WHERE migration = ? AND part = 'expand' AND step = 'end'
    AND finished_at > UTC_TIMESTAMP(3) - INTERVAL 24 HOUR`,
};

/** Until when it is less than a day since it was expanded. Nothing if a day has passed. */
export async function youngUntil(query: Query, engine: Engine, { migration }: Carried): Promise<string | undefined> {
  const [row] = (await query(youngest[engine], [hashOf(migration)])).rows;
  return row && String(row["until"]);
}

export async function refuseTooEarly(query: Query, engine: Engine, one: One): Promise<void> {
  const until = await youngUntil(query, engine, one);
  if (until !== undefined) {
    throw stop({
      code: "migration.too_early",
      message: `The migration ${one.name} was expanded less than 24 hours ago.`,
      where: [fileOf(one)],
      fix: `Wait until ${until}, by the clock of the database.`,
    });
  }
}
