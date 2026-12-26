// The SQL that creates tables (RFC 17 rules 16, 17, 20, 21 and 24 to 26). Every name and text in it is written here.
import type { Engine } from "../connect/connect.ts";
import type { Column } from "./columns.ts";
import type { Key, Table } from "./keys.ts";

/** Without it, a server with other settings would ignore the foreign keys or refuse an index (rule 26). */
const options = {
  postgres: "",
  mariadb: " ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin",
};

/** First the tables with their indexes, then all foreign keys, so that two collections can point to each other. */
export function createStatements(engine: Engine, tables: readonly Table[]): readonly string[] {
  const ofKind = (kind: Key["kind"], write: (table: Table, key: Key) => string) =>
    tables.flatMap((table) => table.keys.filter((key) => key.kind === kind).map((key) => write(table, key)));
  return [
    ...tables.flatMap((table) => [createTable(engine, table), ...createPart(engine, table)]),
    ...ofKind("ix", (table, key) => createIndex(engine, table, key)),
    ...ofKind("fk", (table, key) => addForeignKey(engine, table, key)),
  ];
}

/** Only on MariaDB. Setting it once more changes nothing, and that is how a new month waits for the table. */
export const splitComment = "Split by month";

/** On PostgreSQL, a part is a table with a name of its own. */
export const partForLater = (table: string) => `${table}_rest`;

/** A table that is split begins with one part for everything, and each month is taken out of it. */
const createPart = (engine: Engine, { name, splitBy }: Table): string[] =>
  engine === "postgres" && splitBy !== undefined
    ? [`CREATE TABLE ${quoted(engine, partForLater(name))} PARTITION OF ${quoted(engine, name)} DEFAULT`]
    : [];

function splitText(engine: Engine, splitBy: string | undefined): string {
  if (splitBy === undefined) {
    return "";
  }
  const column = quoted(engine, splitBy);
  return engine === "postgres"
    ? ` PARTITION BY RANGE (${column})`
    : ` COMMENT = '${splitComment}' PARTITION BY RANGE COLUMNS (${column}) (PARTITION \`rest\` VALUES LESS THAN (MAXVALUE))`;
}

function createTable(engine: Engine, { name, columns, keys, splitBy }: Table): string {
  const constraint = (key: Key, kind: string) =>
    `CONSTRAINT ${quoted(engine, key.name)} ${kind} (${listed(engine, key.columns)})`;
  const lines = [
    ...columns.map((column) => columnText(engine, column)),
    ...keys.filter(({ kind }) => kind === "pk").map((key) => constraint(key, "PRIMARY KEY")),
    ...keys.filter(({ kind }) => kind === "uq").map((key) => constraint(key, "UNIQUE")),
  ];
  return `CREATE TABLE ${quoted(engine, name)} (\n  ${lines.join(",\n  ")}\n)${options[engine]}${splitText(engine, splitBy)}`;
}

export function columnText(engine: Engine, { name, type, required, default: value }: Column): string {
  const ofDefault = value === undefined ? "" : ` DEFAULT ${literal(engine, value)}`;
  return `${quoted(engine, name)} ${type}${required ? " NOT NULL" : ""}${ofDefault}`;
}

/**
 * PostgreSQL sorts empty values last, and uses an index for a sorted list only if both say the same. So each field says
 * it, also a required one: the index still fits when the field may be empty one day (rule 16). Of the columns of the
 * framework, those that may be empty say it. A link is never empty.
 */
export function createIndex(engine: Engine, { name, columns, links }: Table, key: Key, kind = "INDEX"): string {
  const emptyFirst = new Set(
    columns
      .filter(({ field, required }) => (field !== undefined && links === undefined) || !required)
      .map((column) => column.name),
  );
  const parts = key.columns.map(
    (column) => quoted(engine, column) + (engine === "postgres" && emptyFirst.has(column) ? " NULLS FIRST" : ""),
  );
  return `CREATE ${kind} ${quoted(engine, key.name)} ON ${quoted(engine, name)} (${parts.join(", ")})`;
}

export const addForeignKey = (engine: Engine, { name }: Table, key: Key): string =>
  `ALTER TABLE ${quoted(engine, name)} ADD CONSTRAINT ${quoted(engine, key.name)} ` +
  `FOREIGN KEY (${listed(engine, key.columns)}) ` +
  // The tables of accounts have no workspace, so the ID is all that points there (RFC 45).
  `REFERENCES ${quoted(engine, key.target ?? "")} (${listed(engine, key.columns.length === 1 ? ["id"] : ["workspace_id", "id"])}) ` +
  `ON DELETE ${key.onDelete === "cascade" ? "CASCADE" : "RESTRICT"}`;

export const listed = (engine: Engine, names: readonly string[]) =>
  names.map((name) => quoted(engine, name)).join(", ");

export function quoted(engine: Engine, name: string): string {
  const mark = engine === "postgres" ? '"' : "`";
  return mark + name.replaceAll(mark, mark + mark) + mark;
}

/**
 * A text of a schema file, as a value in SQL. It counts on the `sql_mode` of RFC 16 rule 42: with NO_BACKSLASH_ESCAPES,
 * a doubled "\" would stay two.
 */
export function literal(engine: Engine, value: string | number | boolean): string {
  if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
    return String(value);
  }
  if (typeof value !== "string") {
    // The types do not hold for what comes from a file, and it would stand in the statement without quotes.
    throw new TypeError("Only a text, a finite number, true and false can be written into a statement.");
  }
  return `${engine === "postgres" ? "E" : ""}'${value.replace(/['\\]/g, "$&$&")}'`;
}
