// Turns the answer of a server into rows (RFC 16 rules 38, 39 and 71).
import type { Json } from "@unpublished/contracts";
import type { Answer, Forms } from "../connect/connect.ts";
import { DatabaseError } from "./errors.ts";
import { readerOf, toOther } from "./values.ts";

/** The form of each column that a statement gives. */
export type Shape = Readonly<Record<string, keyof Forms>>;
export type Row<S extends Shape> = { readonly [K in keyof S]: Forms[S[K]] | null };

export interface Whole<S extends Shape> {
  readonly row: Row<S>;
  /** By the name of the column, and without the empty ones. `fromOther` reads a value. */
  readonly others: Readonly<Record<string, Json>>;
}

export function rowsOf<S extends Shape>({ rows, columns }: Answer, shape: S): readonly Row<S>[] {
  const refuse = (problem: string): never => {
    throw new TypeError(`${problem}. Give "rows" one form for each column of the statement.`);
  };
  for (const [index, column] of columns.entries()) {
    if (!Object.hasOwn(shape, column)) {
      refuse(`The column ${JSON.stringify(column)} has no form`);
    }
    if (columns.indexOf(column) !== index) {
      refuse(`The column ${JSON.stringify(column)} comes twice`);
    }
  }
  const missing = Object.keys(shape).find((name) => !columns.includes(name));
  if (missing !== undefined) {
    refuse(`The form ${JSON.stringify(missing)} has no column`);
  }
  // Once for the answer. For each row, only the values are left to read.
  const readers = Object.entries(shape).map(([column, form]) => ({ column, read: readerOf(form) }));
  return rows.map((given) => {
    const row: Record<string, unknown> = {};
    for (const { column, read } of readers) {
      row[column] = read(given[column]);
    }
    return row as Row<S>;
  });
}

/** The columns of `shape` as `rowsOf` gives them, and all others by what the server says of their type. */
export function wholeOf<S extends Shape>(answer: Answer, shape: S): readonly Whole<S>[] {
  const isKnown = (column: string) => Object.hasOwn(shape, column);
  const rows = rowsOf({ ...answer, columns: answer.columns.filter(isKnown) }, shape);
  const others = answer.columns
    .map((column, index) => ({ column, type: answer.types[index] }))
    .filter(({ column }) => !isKnown(column))
    .map(({ column, type }) => ({ column, type: type ?? unknownType(column) }));
  return rows.map((row, index) => {
    const given = answer.rows[index] ?? {};
    const filled = others.filter(({ column }) => given[column] !== null);
    return {
      row,
      others: Object.fromEntries(filled.map(({ column, type }) => [column, toOther(type, given[column])])),
    };
  });
}

function unknownType(column: string): never {
  throw new DatabaseError(
    "database.failed",
    `The column ${JSON.stringify(column)} has a type that the framework never makes. Look whether something else changed this table.`,
  );
}
