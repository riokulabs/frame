// Finds the records whose field is empty, and passes them on to be filled (RFC 19 rules 18, 31 and 32).
import type { Json } from "@unpublished/contracts";
import type { Model, Ref } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import type { TakeEntry } from "../plan/plan.ts";
import { quoted, type Table } from "../tables/tables.ts";
import type { Walk } from "./carry-out.ts";
import { walkPages } from "./pages.ts";
import type { Step } from "./steps.ts";

export interface FillTask {
  readonly workspaceId: string;
  readonly collection: Ref;
  readonly field: Ref;
  readonly value: Json;
  /** 1,000 at most. */
  readonly ids: readonly string[];
}
export interface TakeTask extends TakeEntry {
  readonly workspaceId: string;
  /** 1,000 at most. Also those of records that are gone, and that have a row all the same. */
  readonly ids: readonly string[];
}
export interface GivenOutTask {
  readonly workspaceId: string;
  /** Those that begin to count. The others that take the same things are in the model. */
  readonly entries: readonly TakeEntry[];
  /** What the migration will write into each record that has no value there. */
  readonly fills?: readonly Pick<FillTask, "collection" | "field" | "value">[];
  /** Those that are there at this moment. */
  readonly tables: readonly Table[];
}
/** Which records code works out, and from what to what. */
export interface CodeTask {
  readonly workspaceId: string;
  readonly collection: Ref;
  /** Of `before`, by which the code reads. A migration can remove them. */
  readonly from: readonly Ref[];
  /** Of `model`, the one of the migration that runs. */
  readonly to: readonly Ref[];
  readonly before: Model;
  readonly model: Model;
  readonly isInTrash: boolean;
}
export interface CodeRecord {
  readonly id: string;
  /** By the names of the fields in `before`. */
  readonly values: Readonly<Record<string, Json>>;
  /** Another one as soon as somebody changes what the code reads, or what it works out. */
  readonly seen: string;
}
/** What a run cannot do itself, because it changes records. */
export interface RecordWork {
  /**
   * In one transaction, and only those that are still empty then. `model` is that of the migration that runs: a later one
   * can have more columns, or miss this field.
   */
  fill(task: FillTask, model: Model): Promise<void>;
  /** In one transaction. Writes the rows of what these records take, and removes those of records that are gone. */
  takeAnew(task: TakeTask, model: Model): Promise<void>;
  /**
   * The records for which there is something to work out. `rest`: they did not fit, because the values are too large to stand in
   * memory together. `kept`: somebody entered a value in each field. `away`: deleted, or restored if they were in the trash.
   */
  readForCode(
    task: CodeTask,
    ids: readonly string[],
  ): Promise<{
    readonly records: readonly CodeRecord[];
    readonly rest: readonly string[];
    readonly kept: number;
    readonly away: readonly string[];
  }>;
  /**
   * In one transaction, and only what is still as it was read. `again`: somebody changed it meanwhile. `refused`: a value does not fit
   * its field, or without a field, other ones were given.
   */
  saveWorkedOut(
    task: CodeTask,
    records: readonly CodeRecord[],
  ): Promise<{
    readonly done: readonly { readonly id: string; readonly hasValue: boolean }[];
    readonly again: readonly string[];
    readonly away: readonly string[];
    readonly refused: readonly { readonly id: string; readonly field?: string }[];
  }>;
  /** How many records of the workspace take part in a moment that is not over yet, and at which too much is given out. */
  givenOutTwice(task: GivenOutTask, model: Model): Promise<number>;
}

/** What an older release adds meanwhile is filled while contracting. */
export function fillRecords(
  engine: Engine,
  { table, column, task }: Extract<Step, { kind: "fill" }>,
  work: RecordWork,
  model: Model,
): Walk {
  return walkPages(
    engine,
    {
      ...{ from: quoted(engine, table), workspace: "workspace_id", id: "id" },
      where: { text: `${quoted(engine, column)} IS NULL` },
    },
    ({ workspaceId, ids }) => work.fill({ workspaceId, ...task, ids }, model),
  );
}
