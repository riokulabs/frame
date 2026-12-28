// Works out new fields of the records that are there, with the code of a migration, while others go on saving them.
import { safeText } from "@unpublished/contracts";
import type { Model, Ref } from "@unpublished/schema";
import type { Engine } from "../../connect/connect.ts";
import { type MigrationProblem, storedCollections } from "../../plan/plan.ts";
import { quoted } from "../../tables/tables.ts";
import type { Finished, Walk } from "../carry-out.ts";
import type { CodeRecord, CodeTask, RecordWork } from "../fill.ts";
import { RunStopped } from "../lease.ts";
import { walkPages } from "../pages.ts";
import { type ClosedCode, type CodeChange, openCode, type WorkedOut } from "./closed-process.ts";
import { CodeWorkers } from "./code-workers.ts";

/** How it went for the records of one collection. */
export interface CodeCount {
  readonly collection: string;
  readonly value: number;
  /** They had something to read, and are empty now. */
  readonly empty: number;
  /** They had nothing to read, and stay empty. */
  readonly nothing: number;
  /** Somebody entered another value. */
  readonly kept: number;
}
interface Place {
  readonly workspaceId: string;
  readonly id: string;
  readonly isInTrash: boolean;
}

/** An error names this many records at most for each reason. */
const mostNamed = 20;

class Tally {
  readonly collection: string;
  value = 0;
  empty = 0;
  nothing = 0;
  kept = 0;
  readonly left = new Map<string, { count: number; readonly places: Place[] }>();

  constructor(collection: string) {
    this.collection = collection;
  }

  count(hasValue: boolean, hadSomething: boolean): void {
    this[hasValue ? "value" : hadSomething ? "empty" : "nothing"] += 1;
  }

  leave(why: string, place: Place): void {
    const known = this.left.get(why) ?? { count: 0, places: [] };
    known.count += 1;
    if (known.places.length < mostNamed) {
      known.places.push(place);
    }
    this.left.set(why, known);
  }
}

type LeftOver = Extract<WorkedOut, { readonly left: unknown }>;
const reasons = {
  threw: "`change` threw",
  nothing: "`change` gave nothing",
  promise: "`change` gave a promise",
  "no answer": "`change` gave no answer in time, or took too much memory",
} as const;
/** With the place in the code, and never with the text of an error: that can hold a value. */
const whyOf = ({ left, at }: LeftOver): string =>
  at === undefined ? reasons[left] : `${reasons[left]} at line ${at.line}, column ${at.column}`;

interface About {
  readonly engine: Engine;
  readonly work: RecordWork;
  readonly one: Finished[number];
  /** The migration before it. The fields that the code reads are those of this one. */
  readonly before: Finished[number];
  readonly table: string;
  readonly collection: Ref;
  /** Hears of each collection, also of what is left in it. */
  readonly onCount: (count: CodeCount, left: LeftRecords | undefined) => void;
}

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;

export const workOutRecords =
  (about: About): Walk =>
  async (turn, signal) => {
    const { one, collection } = about;
    const file = { file: `migrations/${one.name}.ts`, text: one.code ?? "" };
    const open = async () => {
      const opened = await openCode(file);
      if (!opened.ok) {
        throw stopped(opened.problems);
      }
      return opened.code;
    };
    const first = await open();
    const workers = new CodeWorkers(first, open);
    const { name } = one.migration.model.collections.find((other) => isSame(other, collection)) ?? {};
    const changes = [...first.changes.entries()].filter(([, change]) => change.collection === name);
    let hasLeft = false;
    try {
      for (const [index, change] of changes) {
        const tally = await workAll(about, workers, { index, change, turn, signal });
        hasLeft ||= tally.left.size > 0;
      }
    } finally {
      // What still runs would save after the end of the run.
      workers.close();
      await workers.settle().catch(() => {});
    }
    return hasLeft ? "unfinished" : undefined;
  };

interface OneChange extends Pick<PageOf, "index" | "turn" | "signal"> {
  readonly change: CodeChange;
}

/** The records in their table, and then those in the trash. */
async function workAll(about: About, workers: CodeWorkers, { index, change, turn, signal }: OneChange): Promise<Tally> {
  const { engine, work, table, collection, onCount } = about;
  const tally = new Tally(change.collection);
  const task = taskOf(about, change);
  const give = (isInTrash: boolean) => (page: Omit<Page, "isInTrash">) =>
    workers.give(page.workspaceId, (code) =>
      workPage({ work, task, tally, index, code, turn, signal }, { ...page, isInTrash }),
    );
  const rows = { from: quoted(engine, table), workspace: "workspace_id", id: "id" };
  await walkPages(engine, rows, give(false))(turn, signal);
  // Only now: what is deleted meanwhile is in the trash by then.
  await workers.settle();
  const mark = engine === "postgres" ? "$1" : "?";
  const inTrash = {
    ...{ from: "sys_trash", workspace: "workspace_id", id: "record" },
    where: { text: `collection = ${mark}`, value: `${collection.owner}.${collection.id}` },
  };
  await walkPages(engine, inTrash, give(true))(turn, signal);
  await workers.settle();
  const { value, empty, nothing, kept, left } = tally;
  const more = { collection: change.collection, reasons: left, hasPrinted: workers.hasPrinted() };
  onCount({ collection: change.collection, value, empty, nothing, kept }, left.size > 0 ? more : undefined);
  return tally;
}

const stopped = ([first]: readonly MigrationProblem[]) =>
  first === undefined ? new TypeError("The code was refused without a reason.") : new RunStopped(first);

type Task = Omit<CodeTask, "workspaceId" | "isInTrash">;

/** The code names fields, and the same names were compared with the file of the migration. */
function taskOf({ one, before, collection }: About, change: CodeChange): Task {
  const collections = storedCollections(before.migration);
  const old: Model = { ...before.migration.model, collections };
  const refsIn = (all: Model["collections"], names: readonly string[]) => {
    const fields = all.find((other) => isSame(other, collection))?.fields ?? [];
    return names.map((name) => {
      const field = fields.find((other) => other.name === name);
      if (field === undefined) {
        throw new TypeError("The code and the file of the migration name other fields.");
      }
      return { owner: field.owner, id: field.id };
    });
  };
  const { model } = one.migration;
  return {
    collection,
    before: old,
    model,
    from: refsIn(collections, change.from),
    to: refsIn(model.collections, change.to),
  };
}

interface PageOf extends Pick<About, "work"> {
  readonly task: Task;
  readonly tally: Tally;
  readonly index: number;
  readonly code: ClosedCode;
  readonly turn: Parameters<Walk>[0];
  readonly signal: AbortSignal | undefined;
}

interface Page {
  readonly workspaceId: string;
  readonly ids: readonly string[];
  readonly isInTrash: boolean;
}

async function workPage(given: PageOf, { ids, ...where }: Page): Promise<void> {
  const { work, task, signal, tally } = given;
  let left = ids;
  /** Restored since the trash was read. */
  const live: string[] = [];
  while (left.length > 0) {
    signal?.throwIfAborted();
    const read = await work.readForCode({ ...task, ...where }, left);
    tally.kept += read.kept;
    const saved = await workGroup(given, where, read.records);
    live.push(...read.away, ...saved.away);
    left = [...saved.again, ...read.rest];
  }
  if (where.isInTrash && live.length > 0) {
    await workPage(given, { ...where, ids: live, isInTrash: false });
  }
}

/** Works out these records, and saves them in one transaction. */
async function workGroup(
  { work, task, tally, index, code, turn }: PageOf,
  where: Omit<Page, "ids">,
  records: readonly CodeRecord[],
): Promise<{ readonly again: readonly string[]; readonly away: readonly string[] }> {
  if (records.length === 0) {
    return { again: [], away: [] };
  }
  const given = records.map(({ values }) => values);
  const worked = await code.work(index, where.workspaceId, given);
  if (!worked.ok) {
    throw stopped(worked.problems);
  }
  const done = records.flatMap(({ id, seen }, at) => {
    const result = worked.results[at] ?? { left: "no answer" };
    if ("left" in result) {
      tally.leave(whyOf(result), { ...where, id });
      return [];
    }
    return [{ id, seen, values: result.values }];
  });
  // The code can work for long, so this asks for the lease once more.
  await turn(async () => {});
  const saved = await work.saveWorkedOut({ ...task, ...where }, done);
  for (const { id, field } of saved.refused) {
    tally.leave(field === undefined ? otherFields : `a value that ${safeText(field)} does not take`, { ...where, id });
  }
  const readOf = new Map(records.map(({ id, values }) => [id, Object.values(values)]));
  for (const { id, hasValue } of saved.done) {
    tally.count(hasValue, readOf.get(id)?.some((value) => value !== null) === true);
  }
  return saved;
}
const otherFields = "`change` gave other fields than those in `to`";

/** Why records of one collection are left, with those that are named. */
export interface LeftRecords {
  readonly collection: string;
  readonly reasons: Tally["left"];
  readonly hasPrinted: boolean;
}

/** All of a migration at once, so that nobody corrects one collection and only then hears of the next. */
export function leftProblem({ name }: Pick<Finished[number], "name">, all: readonly LeftRecords[]): MigrationProblem {
  const sentences = all.map(({ collection, reasons: own }) => {
    const number = [...own.values()].reduce((sum, { count }) => sum + count, 0);
    const why = [...own].map(([reason, { count }]) => `${reason} (${count})`).join(", ");
    return `${number} records of ${collection}: ${why}.`;
  });
  const printed = all.some(({ hasPrinted }) => hasPrinted) ? " The code printed something, which nobody sees." : "";
  return {
    code: "migration.records_left",
    message: `The migration ${name} could not work out ${sentences.join(" ")} The others are done.${printed}`,
    where: [
      { file: `migrations/${name}.ts` },
      ...all.flatMap(({ collection, reasons: own }) =>
        [...own.values()].flatMap(({ places }) =>
          places.map(({ workspaceId, id, isInTrash }) => ({
            place: `${collection}: workspace ${workspaceId}, record ${id}${isInTrash ? ", in the trash" : ""}`,
          })),
        ),
      ),
    ],
    fix: `Correct these records in the release that runs, or the code and finish it again. Then start again. At most ${mostNamed} are named for each reason.`,
  };
}
