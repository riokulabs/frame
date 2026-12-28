// Writes the rows of a new record, and what changes in one (RFC 24 rules 26, 27, 32, 47, 48 and 56), with the folded
// forms of its texts (RFC 28).
import { DatabaseError, type Session, type Table } from "@unpublished/database";
import type { Collection, Field } from "@unpublished/schema";
import { notFound, RefusedWriteError } from "../error.ts";
import { atOnce, type Put } from "../held-writes.ts";
import { inGroups } from "../statement-size.ts";
import { columnsOf, systemColumns } from "./columns.ts";
import type { Filled } from "./content.ts";
import { addFolds, changeFolds } from "./folds.ts";
import { take } from "./made.ts";
import { tableIn } from "./places.ts";
import type { NewRecord } from "./rights.ts";

/**
 * Each statement comes after the one before it: the row in `sys_record` decides who has the ID. Only one that was given can
 * be wanted by two at once.
 */
export async function writeNew(
  session: Session,
  tables: readonly Table[],
  record: NewRecord,
  { isGiven = false, put = atOnce(session) }: { readonly isGiven?: boolean; readonly put?: Put } = {},
): Promise<void> {
  const { collection, id } = record;
  const entry = {
    workspace_id: session.workspaceId,
    id,
    collection: `${collection.owner}.${collection.id}`,
    state: "live",
  };
  if (isGiven) {
    await take(session, "sys_record", entry);
  } else {
    await put({
      into: "sys_record",
      query: session.build.insertInto("sys_record").values(entry),
      onRefusal: (error) => (isTaken(error) ? idTaken() : error),
    });
  }
  await writeRows(session, tables, [record], put);
}

/** A server takes 65,535 values in one statement. This leaves room. */
const mostValues = 60_000;

/**
 * The rows and the folded forms of records of one collection, of which none points to another one, in as few statements as the
 * server takes. Their entries in `sys_record` are there already.
 */
export async function writeRows(
  session: Session,
  tables: readonly Table[],
  records: readonly NewRecord[],
  put: Put = atOnce(session),
): Promise<void> {
  const [first] = records;
  if (first === undefined) {
    return;
  }
  const table = tableIn(tables, first.collection);
  const rows = records.map((record) => ({
    record,
    columns: {
      workspace_id: session.workspaceId,
      edit_version: record.system["version"],
      ...systemColumns(table, record.system),
      ...columnsOf(table, record.filled),
    },
  }));
  // One statement names its columns once. A value of a disabled plugin can be left out of some of them.
  for (const alike of Map.groupBy(rows, ({ columns }) => Object.keys(columns).join()).values()) {
    const most = Math.floor(mostValues / Object.keys(alike[0]?.columns ?? {}).length);
    for (const group of inGroups(alike, ({ record }) => record.filled.map(({ value }) => value), most)) {
      const values = group.map(({ columns }) => columns);
      await put({
        ...{ into: table.name, query: session.build.insertInto(table.name).values(values), values },
        onRefusal: (error) => refusedRow(error, group[0]?.record.filled ?? []),
      });
      const alike = group.map(({ record }) => record);
      await addFolds({ session, tables, put }, first.collection, alike);
    }
  }
}

export interface Written {
  readonly collection: Collection;
  readonly id: string;
  readonly editVersion: number;
  readonly system: { readonly version: number; readonly updatedAt: string; readonly updatedBy: string | null };
  /** Only those that change: the row can hold more than this release knows. */
  readonly filled: readonly Filled[];
}

export async function writeChange(
  session: Session,
  tables: readonly Table[],
  change: Written,
  put: Put = atOnce(session),
): Promise<void> {
  const { collection, id, system, editVersion, filled } = change;
  const table = tableIn(tables, collection);
  const values = { edit_version: editVersion, ...systemColumns(table, system), ...columnsOf(table, filled) };
  const own = session.build.updateTable(table.name).where("workspace_id", "=", session.workspaceId);
  await put({
    ...{ into: table.name, query: own.set(values).where("id", "=", id), values },
    onCount(count) {
      if (count !== 1) {
        throw new TypeError("A record that is locked was not there when it was written.");
      }
    },
    onRefusal: (error) => refusedRow(error, filled),
  });
  await changeFolds({ session, tables, put }, change);
}

interface Changed {
  readonly collection: Collection;
  /** They are locked. */
  readonly ids: readonly string[];
  /** The same for each of them. */
  readonly values: readonly { readonly field: Field; readonly value: string | null }[];
  /** Another change of the same step has raised the version already. */
  readonly isSameStep: boolean;
  /** Only links of fields with several changed. So whoever has the record open can still save the rest. */
  readonly keepsEdit: boolean;
  readonly updated: { readonly updatedAt: string; readonly updatedBy: string | null };
}

/** The same links of many records, in one statement. */
export async function setLinks(session: Session, tables: readonly Table[], change: Changed): Promise<void> {
  const { collection, ids, isSameStep, keepsEdit, updated } = change;
  const table = tableIn(tables, collection);
  const values = { ...systemColumns(table, updated), ...columnsOf(table, change.values) };
  const count = await session.run(
    session.build
      .updateTable(table.name)
      .set(({ eb }) => {
        const version = eb("version", "+", isSameStep ? 0 : 1);
        // MariaDB goes from left to right, and would count from the new version in the second one.
        return { ...(!keepsEdit && { edit_version: version }), version, ...values };
      })
      .where("workspace_id", "=", session.workspaceId)
      .where("id", "in", ids),
  );
  if (count !== ids.length) {
    throw new TypeError("A record that is locked was not there when it was written.");
  }
}

/** Rules 47 and 48. A target that is not there was deleted after this action had read it. */
function refusedRow(error: unknown, filled: readonly Filled[]): unknown {
  if (isTaken(error)) {
    return new RefusedWriteError("data.conflict", "Another record has this value already.", namesOf(error, filled));
  }
  const links = error instanceof DatabaseError && error.code === "database.reference" ? namesOf(error, filled) : [];
  if (links.length === 0) {
    return error;
  }
  const { code, message, fields } = notFound(links);
  return new RefusedWriteError(code, message, fields);
}

const isTaken = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && error.code === "database.unique";

/** The same whether a hidden record has it, a deleted one, or one of another collection. */
export const idTaken = () =>
  new RefusedWriteError("data.conflict", "This ID is taken. Give another one, or none.", ["id"]);

function namesOf({ fields = [] }: DatabaseError, filled: readonly Filled[]): string[] {
  const isOne = ({ field }: Filled) => fields.some(({ owner, id }) => owner === field.owner && id === field.id);
  return filled.filter(isOne).map(({ name }) => name);
}
