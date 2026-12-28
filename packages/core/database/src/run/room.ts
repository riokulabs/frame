// How much room the columns of texts have on the server, which can be more than the files say (RFC 17 rules 31 and 32, RFC 19 rules 28
// and 69).
import { type Collection, type Field, listOf, type Ref } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { type MigrationProblem, storedCollections, storedNames } from "../plan/plan.ts";
import { type Column, columnsLength, maximumLength, roomIn, type Table, withRoomFor } from "../tables/tables.ts";
import type { Finished } from "./carry-out.ts";
import type { Query } from "./journal.ts";
import * as sql from "./sql.ts";
import type { Step } from "./steps.ts";
import { isSame, storedTables } from "./stored-tables.ts";

const schemas = { postgres: "'public'", mariadb: "DATABASE()" };

interface Found {
  readonly table: string;
  readonly name: string;
  readonly room: number;
  readonly required: boolean;
}

/** Every column of a text that has a limit. */
async function textsOnServer(query: Query, engine: Engine): Promise<readonly Found[]> {
  const { rows } = await query(
    `SELECT table_name AS t, column_name AS c, character_maximum_length AS room, is_nullable AS nullable
     FROM information_schema.columns
     WHERE table_schema = ${schemas[engine]} AND data_type IN ('varchar', 'character varying')`,
    [],
  );
  return rows.map(({ t, c, room, nullable }) => ({
    ...{ table: String(t), name: String(c), room: Number(room), required: nullable === "NO" },
  }));
}

/**
 * What this step has to run on this server. MariaDB writes the whole column anew, so what the step does not change comes from the server.
 * Nothing, if a column has room enough already.
 */
export async function forServer(
  query: Query,
  engine: Engine,
  step: Pick<Extract<Step, { kind: "sql" }>, "sql" | "about">,
): Promise<sql.Sql> {
  const { about } = step;
  if (about === undefined || !("column" in about) || about.column === undefined) {
    return step.sql;
  }
  const { table, column } = about;
  const wanted = roomIn(column);
  if (wanted === undefined || (engine === "postgres" && about.does !== "widen")) {
    return step.sql;
  }
  const there = (await textsOnServer(query, engine)).find((one) => one.table === table.name && one.name === column.name);
  if (about.does === "widen") {
    const hasRoom = there !== undefined && there.room >= wanted;
    return hasRoom ? [] : sql.widenColumn(engine, table, { ...column, required: there?.required ?? false });
  }
  const whole = withRoomFor(column, Math.max(wanted, there?.room ?? 0));
  return about.does === "require" ? sql.requireColumn(engine, table, whole) : sql.allowEmpty(engine, table, whole);
}

/** In bytes, of all columns of one index. */
const longestIndex = 3072;
/** Of what is no text, in an index. */
const bytes: Partial<Record<Column["form"], number>> = { id: 16, decimal: 30 };

const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);

/**
 * Of a database that was made before texts had four widths: what a finished migration adds can be too much for MariaDB there, although it
 * fits by the files. `earlier` are the migrations whose columns can all still be there.
 */
export async function tooWideOnServer(
  query: Query,
  finished: Finished,
  one: Finished[number],
  earlier: Finished,
): Promise<MigrationProblem | undefined> {
  const texts = await textsOnServer(query, "mariadb");
  const names = storedNames({ finished });
  const all = [...earlier, one].map(({ migration }) => migration);
  const tables = all.flatMap((migration) => {
    const made = storedTables("mariadb", migration, one.migration.model, names);
    return made.ok ? made.tables.filter(({ folds, links }) => folds === undefined && links === undefined) : [];
  });
  for (const collection of storedCollections(one.migration)) {
    const own = tables.filter((table) => isSame(table.collection, collection));
    const old = all.flatMap(storedCollections).filter((each) => isSame(each, collection));
    const name = own[0]?.name ?? collection.name;
    const there = new Map(texts.filter(({ table }) => table === name).map((text) => [text.name, text.room]));
    const { wide, problem } = withRoomThere(old, own, (column) => there.get(column) ?? 0);
    if (wide.length > 0 && problem !== undefined) {
      return tooWide(one, name, wide, problem);
    }
  }
  return undefined;
}

/** `old` are the forms that a collection has had, and `tables` its table in each. `roomOf` says how much room a column has now. */
function withRoomThere(old: readonly Collection[], tables: readonly Table[], roomOf: (column: string) => number) {
  const columns = new Map(tables.flatMap((table) => table.columns.map((column) => [column.name, column] as const)));
  const roomFor = (column: Column) => Math.max(roomIn(column) ?? 0, roomOf(column.name));
  const fields = new Map(old.flatMap((one) => one.fields).map((field) => [refText(field), field]));
  const asThere = [...fields.values()].map((field): Field => {
    const column = [...columns.values()].find((one) => isSame(one.field, field));
    return field.type === "string" && column !== undefined ? { ...field, max: roomFor(column) } : field;
  });
  const length = columnsLength(asThere);
  const lengthInIndex = (column: Column) =>
    roomIn(column) === undefined ? (bytes[column.form] ?? 8) : 4 * roomFor(column);
  const indexes = tables.flatMap(({ keys }) => keys.filter(({ kind }) => kind === "ix" || kind === "uq"));
  const longest = Math.max(
    0,
    ...indexes.map((index) =>
      index.columns.flatMap((name) => columns.get(name) ?? []).reduce((sum, column) => sum + lengthInIndex(column), 0),
    ),
  );
  const problem =
    length > maximumLength
      ? `it would be ${length} bytes long, and at most ${maximumLength} are possible`
      : longest > longestIndex
        ? `an index would be ${longest} bytes long, and at most ${longestIndex} are possible`
        : undefined;
  const isWide = (column: Column) => roomIn(column) !== undefined && roomFor(column) > (roomIn(column) ?? 0);
  return { wide: [...columns.values()].filter(isWide), problem };
}

const tooWide = ({ name }: Finished[number], table: string, wide: readonly Column[], what: string): MigrationProblem => ({
  code: "migration.too_large",
  message:
    `This database was made before texts had columns of four widths. In the table ${table}, these have more room than the files say: ` +
    `${listOf(wide.map((column) => column.name))}. With this migration, ${what}.`,
  where: [{ file: `migrations/${name}.json` }, { place: table }],
  fix:
    'If this migration ran on no database yet, take its files away and plan it again with a "text" or a second collection. ' +
    "If it did, make this database anew: a new one has the widths of the files. Its records do not come along.",
});
