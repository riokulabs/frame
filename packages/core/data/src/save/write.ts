/// <reference lib="esnext.temporal" />
// Writes the rows of a new record (RFC 24 rules 26, 27, 32, 47 and 48), with the folded forms of its texts (RFC 28).
import { fold, foldNumber } from "@unpublished/conditions";
import type { Forms } from "@unpublished/contracts";
import { DatabaseError, type Session, stored, systemNames, type Table } from "@unpublished/database";
import type { Collection, SystemField } from "@unpublished/schema";
import { DataError, notFound } from "../error.ts";
import type { Filled } from "./content.ts";
import { tableIn } from "./places.ts";
import type { NewRecord } from "./rights.ts";

/** Each statement comes after the one before it: the row in `sys_record` decides who has the ID. */
export async function writeNew(session: Session, tables: readonly Table[], record: NewRecord): Promise<void> {
  const { collection, id, system, filled } = record;
  const table = tableIn(tables, collection);
  const workspace = { workspace_id: session.workspaceId };
  const entry = { ...workspace, id, collection: `${collection.owner}.${collection.id}`, state: "live" };
  await session.run(session.build.insertInto("sys_record").values(entry)).catch((error: unknown) => {
    throw isTaken(error) ? idTaken() : error;
  });
  const row = {
    ...workspace,
    edit_version: system.version,
    ...systemColumns(table, system),
    ...columnsOf(table, filled),
  };
  await session.run(session.build.insertInto(table.name).values(row)).catch((error: unknown) => {
    throw refusedRow(error, filled);
  });
  // Also if all its texts are empty (RFC 28 rule 14).
  const folds = tables.find((one) => one.folds === foldNumber && isOf(one, collection));
  if (folds !== undefined) {
    const own = { ...workspace, id, ...columnsOf(folds, filled.flatMap(folded)) };
    await session.run(session.build.insertInto(folds.name).values(own));
  }
}

const isOf = ({ collection: { owner, id } }: Table, collection: Collection) =>
  owner === collection.owner && id === collection.id;

/** Only a short text has a folded form (RFC 28 rule 9). */
const folded = (one: Filled): Filled[] =>
  one.field.type === "string" ? [{ ...one, value: one.value === null ? null : fold(String(one.value)) }] : [];

/** Rules 47 and 48. A target that is not there was deleted after this action had read it. */
function refusedRow(error: unknown, filled: readonly Filled[]): unknown {
  if (isTaken(error)) {
    return new DataError("data.conflict", "Another record has this value already.", namesOf(error, filled));
  }
  const links = error instanceof DatabaseError && error.code === "database.reference" ? namesOf(error, filled) : [];
  return links.length > 0 ? notFound(links) : error;
}

const isTaken = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && error.code === "database.unique";

/** The same whether a hidden record has it, a deleted one, or one of another collection. */
const idTaken = () => new DataError("data.conflict", "This ID is taken. Give another one, or none.", ["id"]);

function namesOf({ fields = [] }: DatabaseError, filled: readonly Filled[]): string[] {
  const isOne = ({ field }: Filled) => fields.some(({ owner, id }) => owner === field.owner && id === field.id);
  return filled.filter(isOne).map(({ name }) => name);
}

function systemColumns({ columns }: Table, system: NewRecord["system"]) {
  return Object.fromEntries(
    (Object.entries(systemNames) as [SystemField, string][]).map(([name, own]) => {
      const form = columns.find((column) => column.name === own)?.form ?? "text";
      return [own, sent(form, system[name] ?? null)];
    }),
  );
}

/** Every column gets a value, because the default of a column is only a net for an older release (RFC 17 rule 9). */
function columnsOf({ columns }: Table, filled: readonly Filled[]) {
  return Object.fromEntries(
    filled.flatMap(({ field, value }) => {
      const own = columns.filter((column) => column.field?.owner === field.owner && column.field.id === field.id);
      const parts = partsOf(field.type, value);
      return own.map(({ name, form }, index) => [name, sent(form, parts[index] ?? null)]);
    }),
  );
}

/** One for each column, in the order of `columnNames`. */
function partsOf(type: Filled["field"]["type"], value: unknown): readonly unknown[] {
  if (value === null) {
    return [];
  }
  switch (type) {
    case "money": {
      const { amount, currency } = value as { amount: string; currency: string };
      return [amount, currency];
    }
    case "period": {
      const { start, end } = value as { start: string; end: string | null };
      return [start, end];
    }
    case "zonedDatetime": {
      const { local, zone } = value as { local: string; zone: string };
      return [local, zone, momentIn(local, zone)];
    }
    default:
      return [value];
  }
}

/** Of a time that the clocks skip or have twice, the one that calendars take: later by the gap, or the first. */
const momentIn = (local: string, zone: string) =>
  new Date(Temporal.PlainDateTime.from(local).toZonedDateTime(zone).epochMilliseconds).toISOString();

const cast: readonly (keyof Forms)[] = ["datetime", "localDatetime", "bigint", "decimal", "json"];
const sent = (form: keyof Forms, value: unknown) =>
  cast.includes(form) ? stored(form, value as Forms[typeof form] | null) : value;
