// The columns of a table and their types (RFC 17 rules 3 to 9).
import { type Collection, columnNames, coreMember, type Field, type Ref, roomFor } from "@unpublished/schema";
import type { Engine, Forms } from "../connect/connect.ts";

export interface Column {
  readonly name: string;
  readonly field?: Ref; // absent for a column of the framework
  readonly form: keyof Forms;
  readonly type: string; // as this engine writes it, with its collation
  readonly required: boolean;
  readonly default?: string | number | boolean;
}

/** The first name of a collection or field that was renamed. */
export interface StoredNames {
  (collection: Ref, field?: Ref): string | undefined;
  /** Whether it has a short text or had one before. Then it has a table for its folded forms, until it goes itself. */
  readonly hadText?: (collection: Ref) => boolean;
  /** The largest `max` that this `string` had. Its column has room for that, because none is ever made narrower. */
  readonly widest?: (collection: Ref, field: Ref) => number | undefined;
  /** The same as it was right after this migration. Asked of all of them, a table would count as there before it was made. */
  readonly after?: (migration: object) => StoredNames;
}

export type Typed = Pick<Column, "form" | "type">;

/** Text compares by its characters, and not by the rules of a language (rule 7). */
const collations = { postgres: 'COLLATE "C"', mariadb: "COLLATE utf8mb4_nopad_bin" };
const moments = { postgres: "timestamptz(3)", mariadb: "datetime(3)" };

export const text = (engine: Engine, type: string): Typed => ({ form: "text", type: `${type} ${collations[engine]}` });
export const moment = (engine: Engine): Typed => ({ form: "datetime", type: moments[engine] });
export const id: Typed = { form: "id", type: "uuid" };

/** The columns that each collection has (rules 4 and 5). */
function systemColumns(engine: Engine): Column[] {
  const whole: Typed = { form: "integer", type: "bigint" };
  return [
    { name: "workspace_id", ...id, required: true },
    { name: "id", ...id, required: true },
    { name: "version", ...whole, required: true },
    { name: "edit_version", ...whole, required: true },
    { name: "created_at", ...moment(engine), required: true },
    { name: "created_by", ...id, required: false },
    { name: "updated_at", ...moment(engine), required: true },
    { name: "updated_by", ...id, required: false },
  ];
}

/** Each `string` with the largest `max` that it ever had. What is made or counted from that fits its column. */
export const withRoom = (collection: Collection, names: StoredNames): Collection => ({
  ...collection,
  fields: collection.fields.map((field) =>
    field.type === "string" ? { ...field, max: Math.max(field.max, names.widest?.(collection, field) ?? 0) } : field,
  ),
});

/** For how many characters this column has room. Nothing for one without a limit, and for one that is no text. */
export function roomIn({ type }: Pick<Column, "type">): number | undefined {
  const [, room] = /^varchar\((\d+)\)/.exec(type) ?? [];
  return room === undefined ? undefined : Number(room);
}

/** The same column with room for so many characters. */
export const withRoomFor = (column: Column, room: number): Column => ({
  ...column,
  type: column.type.replace(/^varchar\(\d+\)/, `varchar(${room})`),
});

export function columnsOf(engine: Engine, collection: Collection, names: StoredNames): Column[] {
  const { owner, id } = collection;
  return [
    ...systemColumns(engine),
    ...collection.fields.flatMap((field) => {
      const ref: Ref = { owner: field.owner, id: field.id };
      return columnsOfField(engine, { ...field, name: names({ owner, id }, ref) ?? field.name }, ref);
    }),
  ];
}

/** Who leaves keeps the row, without `user_id` (rule 11). An agent never has one. Only the name is a field (RFC 50). */
export const memberColumns = (engine: Engine): Column[] => [
  ...systemColumns(engine),
  { name: "user_id", ...id, required: false },
  { name: "kind", ...text(engine, "varchar(16)"), required: true },
  { name: "state", ...text(engine, "varchar(16)"), required: true },
  ...coreMember.fields.flatMap((field) =>
    // Its texts have room for the longest one, whatever their `max` is.
    columnsOfField(engine, field.type === "string" ? { ...field, max: 512 } : field, {
      owner: field.owner,
      id: field.id,
    }),
  ),
];

function columnsOfField(engine: Engine, field: Field, ref: Ref): Column[] {
  const types = typesOf(engine, field);
  const value = defaultOf(engine, field);
  const isRequired = !("required" in field) || field.required;
  return columnNames(field).flatMap((name, index) => {
    const typed = types[index];
    // A period without an end goes on.
    const required = isRequired && !(field.type === "period" && index === 1);
    return typed === undefined
      ? []
      : [{ name, field: ref, ...typed, required, ...(value === undefined ? {} : { default: value }) }];
  });
}

/** One for each column, in the order of `columnNames`. */
function typesOf(engine: Engine, field: Field): readonly Typed[] {
  switch (field.type) {
    case "string":
      return [text(engine, `varchar(${roomFor(field.max)})`)];
    case "text":
      return [text(engine, engine === "postgres" ? "text" : "mediumtext")];
    case "enum":
    case "state":
      return [text(engine, "varchar(64)")];
    case "integer":
    case "number":
      return [{ form: "integer", type: "bigint" }];
    case "bigint":
      return [{ form: "bigint", type: "bigint" }];
    case "decimal":
      return [decimal(engine, field.precision, field.scale)];
    case "float":
      return [{ form: "float", type: engine === "postgres" ? "double precision" : "double" }];
    case "boolean":
      return [{ form: "boolean", type: "boolean" }];
    case "date":
      return [{ form: "date", type: "date" }];
    case "time":
      return [{ form: "time", type: "time(0)" }];
    case "datetime":
      return [moment(engine)];
    case "relation":
      return [id];
    case "file":
      return [];
    case "money":
      return [decimal(engine, 19, 4), text(engine, "char(3)")];
    case "period":
      return [moment(engine), moment(engine)];
    case "zonedDatetime":
      return [
        { form: "localDatetime", type: engine === "postgres" ? "timestamp(3)" : "datetime(3)" },
        text(engine, "varchar(64)"),
        moment(engine),
      ];
  }
}

const decimal = (engine: Engine, precision: number, scale: number): Typed => ({
  form: "decimal",
  type: `${engine === "postgres" ? "numeric" : "decimal"}(${precision},${scale})`,
});

/** Those by which a field is found and sorted. Of a time with its zone, that is its moment alone. */
export const comparedColumns = <Any extends Pick<Column, "form">>(own: readonly Any[]): readonly Any[] =>
  own[0]?.form === "localDatetime" ? own.slice(-1) : own;

/** Only a net for an older release, because `data` always sends every value (rule 9). */
function defaultOf(engine: Engine, field: Field): Column["default"] {
  switch (field.type) {
    case "state":
      return field.initial.id;
    case "string": // its folded form could not have one (RFC 28 rule 10)
    case "text":
    case "money":
    case "period":
    case "zonedDatetime":
    case "relation":
    case "file":
    case "number":
      return undefined;
    case "datetime":
      // MariaDB refuses a table with the "Z".
      return engine === "mariadb" ? field.default?.replace(/Z$/, "") : field.default;
    default:
      return field.default;
  }
}
