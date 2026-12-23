// A condition as the `where` of a statement (RFC 21 rules 27 to 31).
import { checkedParams, type Item, type Params, type Part, type Plain } from "@unpublished/conditions";
import type { Form, Ref } from "@unpublished/contracts";
import { type ComparisonOperatorExpression, type Expression, expressionBuilder, type SqlBool } from "kysely";
import { type Column, systemNames, type Table } from "../tables/tables.ts";

/** Where the condition stands. */
export interface ConditionAt {
  /** All tables of the model. */
  readonly tables: readonly Table[];
  /** The collection whose records the condition is about. */
  readonly collection: Ref;
  /** The name that its table has in the statement. The caller ties it to the workspace. */
  readonly name: string;
}
/** Writes a value of these forms for either server. */
export type StoredValue = (form: "bigint" | "decimal" | "datetime", value: string) => Expression<unknown>;

type Comparison = Extract<Plain, { field: Part }>;
type Relation = Extract<Plain, { collection: Ref }>;
interface Source {
  readonly table: Table;
  readonly name: string;
  /** The nearest table that is tied to the workspace: this one, or one around it. */
  readonly tied: string | undefined;
}
interface Statement {
  readonly tables: readonly Table[];
  readonly params: Params | undefined;
  readonly stored: StoredValue;
  /** A name that no other table of the statement has. */
  newName(): string;
}

const build = expressionBuilder<Record<string, Record<string, unknown>>, string>();
const always = (answer: boolean): Expression<SqlBool> => build.lit(answer);

/** No collection has such a name, because none begins with "sys_". */
const relatedName = /^sys_r\d+$/;

/**
 * An empty column passes no comparison. So a record fits where this is true, and `null` and `false` are the same. It
 * throws a `TypeError` for what it does not know, and never leaves it out: without it, more records would fit.
 */
export function whereOf(at: ConditionAt, plain: Plain, stored: StoredValue, params?: Params): Expression<SqlBool> {
  if (relatedName.test(at.name)) {
    throw new TypeError("The name of the table is one that a condition gives to related tables.");
  }
  let count = 0;
  const newName = () => {
    count += 1;
    return `sys_r${count}`;
  };
  const { tables, collection, name } = at;
  const table = tableOf(tables, collection);
  return partOf({ tables, params, stored, newName }, { table, name, tied: isGlobal(table) ? undefined : name }, plain);
}

function partOf(statement: Statement, source: Source, plain: Plain): Expression<SqlBool> {
  if ("and" in plain) {
    const parts = plain.and.map((part) => partOf(statement, source, part));
    return parts.length === 0 ? always(true) : build.and(parts);
  }
  if ("or" in plain) {
    const parts = plain.or.map((part) => partOf(statement, source, part));
    return parts.length === 0 ? always(false) : build.or(parts);
  }
  if ("isMissing" in plain) {
    return always(paramIn(statement.params, plain.isMissing) === undefined);
  }
  if ("relation" in plain) {
    return related(statement, source, plain);
  }
  if ("field" in plain) {
    return compared(statement, source, plain);
  }
  throw new TypeError("Nobody knows this part of a condition.");
}

/** Without a join, so that no record comes twice (rule 28). */
function related(statement: Statement, source: Source, plain: Relation): Expression<SqlBool> {
  const { relation, collection } = plain;
  const inner = "some" in plain ? plain.some : plain.none;
  if (inner === undefined) {
    throw new TypeError("The plain form asks about related records only with `some` and `none`.");
  }
  const table = tableOf(statement.tables, collection);
  const name = statement.newName();
  const other: Source = { table, name, tied: isGlobal(table) ? source.tied : name };
  if (!isGlobal(table) && source.tied === undefined) {
    throw new TypeError(`Nothing ties the table ${table.name} to a workspace.`);
  }
  const [from, to] =
    "to" in relation
      ? [`${other.name}.id`, columnOf(source, relation.to)]
      : [columnOf(other, relation.from.field), `${source.name}.id`];
  const all = build.selectFrom(`${table.name} as ${name}`).select(`${name}.id`);
  const own = isGlobal(table) ? all : all.whereRef(`${name}.workspace_id`, "=", `${source.tied}.workspace_id`);
  const records = own.whereRef(from, "=", to).where(partOf(statement, other, inner));
  return "some" in plain ? build.exists(records) : build.not(build.exists(records));
}

/** Each compares with one value. The first operator is that of the statement. */
const comparisons: Readonly<Record<string, readonly [ComparisonOperatorExpression, ((text: string) => string)?]>> = {
  eq: ["="],
  ne: ["<>"],
  lt: ["<"],
  lte: ["<="],
  gt: [">"],
  gte: [">="],
  contains: ["like", (text) => `%${text}%`],
  notContains: ["not like", (text) => `%${text}%`],
  startsWith: ["like", (text) => `${text}%`],
  notStartsWith: ["not like", (text) => `${text}%`],
};

function compared(statement: Statement, source: Source, plain: Comparison): Expression<SqlBool> {
  const { op, form, value: wanted } = plain;
  const column = build.ref(columnOf(source, plain.field, form));
  if (op === "isEmpty" || op === "isPresent") {
    return build(column, op === "isEmpty" ? "is" : "is not", null);
  }
  if (columnsOf(source.table, plain.field).length > 1) {
    throw new TypeError("An amount is not compared without its currency.");
  }
  const isList = op === "in" || op === "notIn";
  const comparison = Object.hasOwn(comparisons, op) ? comparisons[op] : undefined;
  if (!isList && comparison === undefined) {
    throw new TypeError("Nobody knows this comparison.");
  }
  const isParam = typeof wanted === "object" && "param" in wanted;
  const value = isParam ? paramIn(statement.params, wanted.param) : wanted;
  if (value === undefined) {
    if (isParam) {
      return always(false); // Rule 21: also for each opposite.
    }
    throw new TypeError(`The comparison ${op} needs a value.`);
  }
  if (Array.isArray(value) !== isList) {
    throw new TypeError(`The comparison ${op} ${isList ? "needs a list" : "takes no list"}.`);
  }
  const { stored } = statement;
  if (comparison === undefined) {
    const items = (value as readonly Item[]).map((item) => sent(stored, form, item));
    if (items.length === 0) {
      return op === "in" ? always(false) : build(column, "is not", null);
    }
    return build(column, op === "in" ? "in" : "not in", items);
  }
  const [operator, pattern] = comparison;
  return build(column, operator, sent(stored, form, pattern === undefined ? value : pattern(plainText(form, value))));
}

/** In a `like`, these three mean something else than themselves (rule 30). */
function plainText(form: Form, value: unknown): string {
  if (form !== "text" || typeof value !== "string") {
    throw new TypeError("Only a text can be looked for, and only in a text.");
  }
  return value.replace(/[\\%_]/g, "\\$&");
}

/** The value itself never stands in the text of the statement. */
function sent(stored: StoredValue, form: Form, value: unknown): Expression<unknown> {
  switch (form) {
    case "bigint":
    case "decimal":
    case "datetime":
      if (typeof value === "string") {
        return stored(form, value);
      }
      break;
    case "integer":
    case "float":
      if (typeof value === "number") {
        return build.val(value);
      }
      break;
    case "boolean":
      if (typeof value === "boolean") {
        return build.val(value);
      }
      break;
    case "id":
    case "text":
    case "date":
    case "time":
      if (typeof value === "string") {
        return build.val(value);
      }
      break;
    default: // The others are only empty or not.
  }
  throw new TypeError(`This is no value to compare with the form ${form}.`);
}

const paramIn = (params: Params | undefined, name: string) =>
  params !== undefined && Object.hasOwn(params[checkedParams], name) ? params[checkedParams][name] : undefined;

function tableOf(tables: readonly Table[], { owner, id }: Ref): Table {
  const table = tables.find(({ collection }) => collection.owner === owner && collection.id === id);
  if (table === undefined) {
    throw new TypeError(`There is no table for the collection ${owner}.${id}.`);
  }
  return table;
}

/** The table of a `global` collection. */
const isGlobal = ({ columns }: Table) => !columns.some(({ name }) => name === "workspace_id");

const columnsOf = ({ columns }: Table, part: Part): readonly Column[] =>
  columns.filter(({ name, field }) =>
    "system" in part ? name === systemNames[part.system] : field?.owner === part.owner && field.id === part.id,
  );

/** With the name of its table in front. A field with several columns is empty when its first one is. */
function columnOf({ table, name }: Source, part: Part, form: Form = "id"): string {
  const [column] = columnsOf(table, part);
  if (column?.form !== form) {
    throw new TypeError(`The table ${table.name} has no column of the form ${form} for this field.`);
  }
  return `${name}.${column.name}`;
}
