// The SQL of each kind of step (RFC 19 rules 3, 9, 12 and 56). On MariaDB it says how the server has to do it.
import type { Engine } from "../connect/connect.ts";
import {
  addForeignKey,
  type Column,
  columnText,
  createIndex,
  type Key,
  keyName,
  listed,
  literal,
  quoted,
  type Table,
} from "../tables/tables.ts";

/** What each engine runs, one after another. */
export type Sql = readonly string[];

/** An instant step has no `LOCK`: nobody could write meanwhile, and it is over at once. */
const ways = {
  instant: "ALGORITHM=INSTANT",
  noCopy: "ALGORITHM=NOCOPY, LOCK=NONE",
  rebuild: "ALGORITHM=INPLACE, LOCK=NONE",
};

const alter = (engine: Engine, { name }: Table, what: string, way: keyof typeof ways): string =>
  `ALTER TABLE ${quoted(engine, name)} ${what}${engine === "mariadb" ? `, ${ways[way]}` : ""}`;

/** It may be empty and has no default yet. With one, both databases would write it into every record (rule 3). */
export function addColumn(engine: Engine, table: Table, { default: _, ...column }: Column): Sql {
  return [alter(engine, table, `ADD COLUMN ${columnText(engine, { ...column, required: false })}`, "instant")];
}

/** Of a table of the framework, with the text that a form has for it. */
export const addWrittenColumn = (engine: Engine, table: Table, name: string, text: string): Sql => [
  alter(engine, table, `ADD COLUMN ${quoted(engine, name)} ${text}`, "instant"),
];

export const dropColumn = (engine: Engine, table: Table, { name }: Pick<Column, "name">): Sql => [
  alter(engine, table, `DROP COLUMN ${quoted(engine, name)}`, "instant"),
];

export function setDefault(engine: Engine, table: Table, { name, default: value }: Column): Sql {
  const what = value === undefined ? "DROP DEFAULT" : `SET DEFAULT ${literal(engine, value)}`;
  return [alter(engine, table, `ALTER COLUMN ${quoted(engine, name)} ${what}`, "instant")];
}

/** Nothing is copied, and no index is built anew. MariaDB takes the whole column anew, so `column` says whether it may be empty now. */
export const widenColumn = (engine: Engine, table: Table, column: Column): Sql => [
  engine === "mariadb"
    ? alter(engine, table, `MODIFY COLUMN ${columnText(engine, column)}`, "instant")
    : alter(engine, table, `ALTER COLUMN ${quoted(engine, column.name)} TYPE ${column.type}`, "instant"),
];

/** `column` is what it becomes. MariaDB takes the whole column anew, also its default. */
export function allowEmpty(engine: Engine, table: Table, column: Column): Sql {
  if (engine === "mariadb") {
    return [alter(engine, table, `MODIFY COLUMN ${columnText(engine, column)}`, "rebuild")];
  }
  const name = `ALTER COLUMN ${quoted(engine, column.name)}`;
  const dropsDefault = column.default === undefined ? `, ${name} DROP DEFAULT` : "";
  return [alter(engine, table, `${name} DROP NOT NULL${dropsDefault}`, "rebuild")];
}

/** Of a table of the framework. `text` is the whole column, as MariaDB takes it. */
export const allowEmptyWritten = (engine: Engine, table: Table, column: string, text: string): Sql => [
  engine === "mariadb"
    ? alter(engine, table, `MODIFY COLUMN ${quoted(engine, column)} ${text}`, "rebuild")
    : alter(engine, table, `ALTER COLUMN ${quoted(engine, column)} DROP NOT NULL`, "instant"),
];

/** Of a table of the framework, with the text of a fixed value. */
export const setWrittenDefault = (engine: Engine, table: Table, column: string, value: string): Sql => [
  alter(engine, table, `ALTER COLUMN ${quoted(engine, column)} SET DEFAULT ${value}`, "instant"),
];

/**
 * PostgreSQL reads the table while it validates the check, and writes go on. Then `NOT NULL` needs no reading. The check only
 * has to have a name of its own within the table.
 */
export const requireColumn = (engine: Engine, table: Table, column: Column): Sql =>
  requireWrittenColumn(engine, table, column.name, columnText(engine, column));

/** Of a table of the framework. `text` is the whole column, as MariaDB takes it. */
export function requireWrittenColumn(engine: Engine, table: Table, column: string, text: string): Sql {
  if (engine === "mariadb") {
    return [alter(engine, table, `MODIFY COLUMN ${text}`, "rebuild")];
  }
  const [name, constraint] = [quoted(engine, column), quoted(engine, keyName("ck", table.name, [column]))];
  return [
    `ADD CONSTRAINT ${constraint} CHECK (${name} IS NOT NULL) NOT VALID`,
    `VALIDATE CONSTRAINT ${constraint}`,
    `ALTER COLUMN ${name} SET NOT NULL`,
    `DROP CONSTRAINT ${constraint}`,
  ].map((what) => alter(engine, table, what, "rebuild"));
}

/** On PostgreSQL a unique index becomes the constraint that a new table has. It cannot have another order then. */
export function addIndex(engine: Engine, table: Table, key: Key): Sql {
  const unique = (kind: string) =>
    `CREATE UNIQUE ${kind} ${quoted(engine, key.name)} ON ${quoted(engine, table.name)} (${listed(engine, key.columns)})`;
  if (engine === "mariadb") {
    return [`${key.kind === "uq" ? unique("INDEX") : createIndex(engine, table, key)} ALGORITHM=NOCOPY LOCK=NONE`];
  }
  const [name, kind] = [quoted(engine, key.name), "INDEX CONCURRENTLY"];
  return key.kind === "uq"
    ? [unique(kind), alter(engine, table, `ADD CONSTRAINT ${name} UNIQUE USING INDEX ${name}`, "instant")]
    : [createIndex(engine, table, key, kind)];
}

export function dropIndex(engine: Engine, table: Table, { name, kind }: Key): Sql {
  if (engine === "mariadb") {
    return [alter(engine, table, `DROP INDEX ${quoted(engine, name)}`, "noCopy")];
  }
  return [
    kind === "uq"
      ? alter(engine, table, `DROP CONSTRAINT ${quoted(engine, name)}`, "instant")
      : `DROP INDEX CONCURRENTLY ${quoted(engine, name)}`,
  ];
}

/** Without `foreign_key_checks=0`, MariaDB would copy the table. */
export function addKeyToOther(engine: Engine, table: Table, key: Key): Sql {
  const text = addForeignKey(engine, table, key);
  return engine === "mariadb"
    ? ["SET SESSION foreign_key_checks=0", `${text}, ${ways.noCopy}`]
    : [`${text} NOT VALID`, alter(engine, table, `VALIDATE CONSTRAINT ${quoted(engine, key.name)}`, "noCopy")];
}

export const dropKeyToOther = (engine: Engine, table: Table, { name }: Key): Sql => [
  alter(
    engine,
    table,
    `${engine === "mariadb" ? "DROP FOREIGN KEY" : "DROP CONSTRAINT"} ${quoted(engine, name)}`,
    "instant",
  ),
];

export const dropTable = (engine: Engine, { name }: Table): Sql => [`DROP TABLE ${quoted(engine, name)}`];

const both = ["workspace_id", "id"];
const columnsAs = (engine: Engine, alias: string, names: readonly string[]) =>
  names.map((name) => `${alias}.${quoted(engine, name)}`);
const equal = (engine: Engine, [a, b]: readonly [string, string], pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([one, other]) => `${a}.${quoted(engine, one)} = ${b}.${quoted(engine, other)}`).join(" AND ");
/** A link has no ID, so there it is the record that has the link. */
const recordsOf = (engine: Engine, { name, links }: Table) => {
  const asId = `${columnsAs(engine, "r", ["record"]).join("")} AS ${quoted(engine, "id")}`;
  const [workspace, id] = columnsAs(engine, "r", both);
  return `SELECT ${workspace}, ${links === undefined ? id : asId} FROM ${quoted(engine, name)} AS r`;
};

/** The workspace and ID of each record that has nothing there. */
export const findEmpty = (engine: Engine, table: Table, { name }: Column): string =>
  `${recordsOf(engine, table)} WHERE r.${quoted(engine, name)} IS NULL`;

/** Those that have the same as another. Empty ones never are the same. */
export function findRepeated(engine: Engine, table: Table, { columns }: Key): string {
  const names = listed(engine, columns);
  const some = columns.slice(1).map((name) => `${quoted(engine, name)} IS NOT NULL`);
  const same = columns.map((name) => [name, name] as const);
  return (
    `${recordsOf(engine, table)} JOIN (SELECT ${names} FROM ${quoted(engine, table.name)} WHERE ${some.join(" AND ")} ` +
    `GROUP BY ${names} HAVING count(*) > 1) AS d ON ${equal(engine, ["r", "d"], same)}`
  );
}

/** Those that point to a record that is not there. */
export function findBroken(
  engine: Engine,
  table: Table,
  { columns: [workspace = "", column = ""], target }: Key,
): string {
  const link = equal(
    engine,
    ["t", "r"],
    [
      ["workspace_id", workspace],
      ["id", column],
    ],
  );
  return (
    `${recordsOf(engine, table)} LEFT JOIN ${quoted(engine, target ?? "")} AS t ON ${link} ` +
    `WHERE r.${quoted(engine, column)} IS NOT NULL AND t.${quoted(engine, "id")} IS NULL`
  );
}
