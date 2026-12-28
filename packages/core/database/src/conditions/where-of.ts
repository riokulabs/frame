// A condition as the `where` of a statement (RFC 21 rules 27 to 31 and 38).
import {
  checkedParams,
  foldNumber,
  type Item,
  type Params,
  type Part,
  type Plain,
  type Way,
} from "@unpublished/conditions";
import type { Form, Ref } from "@unpublished/contracts";
import { type ComparisonOperatorExpression, type Expression, expressionBuilder, type SqlBool } from "kysely";
import { type Column, comparedColumns, systemNames, type Table } from "../tables/tables.ts";
import { evenCount } from "../transaction/lists.ts";
import { held, type Slot } from "../transaction/slots.ts";

/** By its name, for a statement that is prepared: one that nobody gave has no value. */
export type ParamSlots = (name: string) => Slot<Value | undefined>;
type Value = Item | readonly Item[];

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
  readonly params: ParamSlots;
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
export function whereOf(
  at: ConditionAt,
  plain: Plain,
  stored: StoredValue,
  given?: Params | ParamSlots,
): Expression<SqlBool> {
  if (relatedName.test(at.name)) {
    throw new TypeError("The name of the table is one that a condition gives to related tables.");
  }
  let count = 0;
  const newName = () => {
    count += 1;
    return `sys_r${count}`;
  };
  const params: ParamSlots = typeof given === "function" ? given : (param) => held(paramIn(given, param));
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
    return always(statement.params(plain.isMissing).ask(isMissing));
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
  const { relation, collection, several } = plain;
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
  if (several) {
    const records = severalLinks(statement, source, other, { relation, inner });
    return "some" in plain ? build.exists(records) : build.not(build.exists(records));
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

/**
 * The links of the record, with the record behind each. If nothing is asked about that one, the links are enough: a foreign
 * key keeps both ends. Each table is tied to the workspace.
 */
function severalLinks(
  statement: Statement,
  source: Source,
  other: Source,
  { relation, inner }: { readonly relation: Way; readonly inner: Plain },
) {
  const [holder, field] =
    "to" in relation ? [source.table.collection, relation.to] : [relation.from.collection, relation.from.field];
  const table = statement.tables.find(
    ({ links, collection }) => links !== undefined && isSame(links, field) && isSame(collection, holder),
  );
  if (table === undefined || source.tied !== source.name || other.tied !== other.name) {
    throw new TypeError(`There is no table with the links of the field ${field.owner}.${field.id}.`);
  }
  const name = statement.newName();
  const [here, there] = "to" in relation ? ["record", "target"] : ["target", "record"];
  const links = build
    .selectFrom(`${table.name} as ${name}`)
    .select(`${name}.${there}`)
    .whereRef(`${name}.workspace_id`, "=", `${source.name}.workspace_id`)
    .whereRef(`${name}.${here}`, "=", `${source.name}.id`);
  return "and" in inner && inner.and.length === 0
    ? links
    : links
        .innerJoin(`${other.table.name} as ${other.name}`, (join) =>
          join
            .onRef(`${other.name}.workspace_id`, "=", `${name}.workspace_id`)
            .onRef(`${other.name}.id`, "=", `${name}.${there}`),
        )
        .where(partOf(statement, other, inner));
}

interface ComparisonInSql {
  readonly operator: ComparisonOperatorExpression;
  /** What is sent in place of a text. */
  readonly sends?: (text: string) => string;
  /** With the first text behind all that begin with the value, if there is one. */
  readonly behind?: { readonly operator: "<" | ">="; readonly join: "and" | "or" };
}

/**
 * Each compares with one value. `startsWith` is no `like`: with an index, MariaDB looks for `like 'b%'` only up to U+FFFF, and
 * leaves out "b" with an emoji behind it. Both servers order texts by the numbers of their characters, so all that begin with
 * "b" stand from "b" on and before "c", and an index finds them there. The opposite is all that stand outside.
 */
const comparisons: Readonly<Record<string, ComparisonInSql>> = {
  eq: { operator: "=" },
  ne: { operator: "<>" },
  lt: { operator: "<" },
  lte: { operator: "<=" },
  gt: { operator: ">" },
  gte: { operator: ">=" },
  contains: { operator: "like", sends: (text) => `%${escaped(text)}%` },
  notContains: { operator: "not like", sends: (text) => `%${escaped(text)}%` },
  startsWith: { operator: ">=", sends: (text) => text, behind: { operator: "<", join: "and" } },
  notStartsWith: { operator: "<", sends: (text) => text, behind: { operator: ">=", join: "or" } },
};

function compared(statement: Statement, source: Source, plain: Comparison): Expression<SqlBool> {
  const { op, form } = plain;
  if (plain.folded) {
    return comparedFolded(statement, source, plain);
  }
  const column = build.ref(columnOf(source, plain.field, form));
  if (op === "isEmpty" || op === "isPresent") {
    return build(column, op === "isEmpty" ? "is" : "is not", null);
  }
  const given = slotIn(statement.params, plain);
  if (columnsOf(source.table, plain.field).length > 1) {
    return comparedAmount(statement, source, plain, given);
  }
  const isList = op === "in" || op === "notIn";
  const comparison = Object.hasOwn(comparisons, op) ? comparisons[op] : undefined;
  if (!isList && comparison === undefined) {
    throw new TypeError("Nobody knows this comparison.");
  }
  if (given.ask(isMissing)) {
    return always(false);
  }
  if (plain.whenEmpty !== undefined && typeof plain.value === "object" && given.ask((value) => value === "")) {
    return plain.whenEmpty ? build(column, "is not", null) : always(false);
  }
  if (given.ask((value) => Array.isArray(value)) !== isList) {
    throw new TypeError(`The comparison ${op} ${isList ? "needs a list" : "takes no list"}.`);
  }
  const { stored } = statement;
  if (comparison === undefined) {
    const count = given.ask((value) => evenCount(listIn(value).length));
    if (count === 0) {
      return op === "in" ? always(false) : build(column, "is not", null);
    }
    // The last one comes again until the list is full.
    const items = Array.from({ length: count }, (_, index) =>
      given.send((value) => sent(stored, form, listIn(value)[index] ?? listIn(value).at(-1))),
    );
    return build(column, op === "in" ? "in" : "not in", items);
  }
  const { operator, sends, behind } = comparison;
  if (sends === undefined) {
    return build(
      column,
      operator,
      given.send((value) => sent(stored, form, value)),
    );
  }
  const first = build(
    column,
    operator,
    given.send((value) => sent(stored, form, sends(textIn(form, value)))),
  );
  if (behind === undefined || !given.ask((value) => firstBehind(textIn(form, value)) !== undefined)) {
    return first;
  }
  const end = given.send((value) => sent(stored, form, firstBehind(textIn(form, value))));
  return build[behind.join]([first, build(column, behind.operator, end)]);
}

/**
 * By the row with the folded forms of the record, which is tied to it. A record without such a row counts as one whose
 * texts are empty (RFC 28 rules 16 and 26).
 */
function comparedFolded(
  statement: Statement,
  source: Source,
  { folded: _, ...plain }: Comparison,
): Expression<SqlBool> {
  const { owner, id } = source.table.collection;
  const table = statement.tables.find(
    ({ folds, collection }) => folds === foldNumber && collection.owner === owner && collection.id === id,
  );
  if (table === undefined || plain.form !== "text" || isGlobal(source.table)) {
    throw new TypeError(`The table ${source.table.name} has no folded form for this field.`);
  }
  const name = statement.newName();
  const isEmpty = plain.op === "isEmpty";
  const rows = build
    .selectFrom(`${table.name} as ${name}`)
    .select(`${name}.id`)
    .whereRef(`${name}.workspace_id`, "=", `${source.name}.workspace_id`)
    .whereRef(`${name}.id`, "=", `${source.name}.id`)
    .where(compared(statement, { table, name, tied: name }, isEmpty ? { ...plain, op: "isPresent" } : plain));
  return isEmpty ? build.not(build.exists(rows)) : build.exists(rows);
}

/** A param without a value passes no comparison, also none of the opposites (rule 21). */
const isMissing = (value: Value | undefined) => value === undefined;
const listIn = (value: Value | undefined): readonly unknown[] => (Array.isArray(value) ? value : []);

function slotIn(params: ParamSlots, { op, value }: Comparison): Slot<Value | undefined> {
  if (value === undefined) {
    throw new TypeError(`The comparison ${op} needs a value.`);
  }
  // What the rule of a role says itself is the same for everybody with this role.
  return typeof value === "object" && "param" in value ? params(value.param) : held<Value | undefined>(value);
}

const orders: Readonly<Record<string, ComparisonOperatorExpression>> = { lt: "<", lte: "<=", gt: ">", gte: ">=" };

/** Only with an amount in the same currency (rule 38). */
function comparedAmount(
  { stored }: Statement,
  source: Source,
  { field, op, form }: Comparison,
  value: Slot<Value | undefined>,
): Expression<SqlBool> {
  const order = Object.hasOwn(orders, op) ? orders[op] : undefined;
  if (order === undefined && op !== "isOther") {
    throw new TypeError("An amount does not have this comparison.");
  }
  const amount = columnOf(source, field, form);
  const currency = "system" in field || "currencyOf" in field ? "" : columnOf(source, { currencyOf: field }, "text");
  if (value.ask(isMissing)) {
    return always(false);
  }
  const given = value.send((one) => sent(stored, "text", amountIn(one).currency));
  return order === undefined
    ? build(currency, "<>", given)
    : build.and([
        build(currency, "=", given),
        build(
          amount,
          order,
          value.send((one) => sent(stored, form, amountIn(one).amount)),
        ),
      ]);
}

function amountIn(value: Value | undefined): { readonly amount?: unknown; readonly currency: unknown } {
  if (typeof value !== "object" || !("currency" in value)) {
    throw new TypeError("An amount is compared with an amount and its currency.");
  }
  return value;
}

function textIn(form: Form, value: unknown): string {
  if (form !== "text" || typeof value !== "string") {
    throw new TypeError("Only a text can be looked for, and only in a text.");
  }
  return value;
}

/** In a `like`, these three mean something else than themselves. */
function escaped(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

const [beforeSurrogates, behindSurrogates, lastOfAll] = [0xd7ff, 0xe000, 0x10ffff];

/**
 * The first text behind all that begin with this one: its last character is the next one. The last character of Unicode has no
 * next one, so then the one before it counts. Nothing if there is no such text. Half of a surrogate pair is no character.
 */
function firstBehind(text: string): string | undefined {
  const characters = [...text];
  for (let last = characters.pop(); last !== undefined; last = characters.pop()) {
    const number = last.codePointAt(0) ?? lastOfAll;
    if (number < lastOfAll) {
      const next = number === beforeSurrogates ? behindSurrogates : number + 1;
      return characters.join("") + String.fromCodePoint(next);
    }
  }
  return undefined;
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

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;

/** The table of a `global` collection. */
const isGlobal = ({ columns }: Table) => !columns.some(({ name }) => name === "workspace_id");

function columnsOf({ columns }: Table, part: Part): readonly Column[] {
  if ("system" in part) {
    return columns.filter(({ name }) => name === systemNames[part.system]);
  }
  const { owner, id } = "currencyOf" in part ? part.currencyOf : part;
  const own = comparedColumns(columns.filter(({ field }) => field?.owner === owner && field.id === id));
  // Only an amount has a second column behind a decimal.
  return "currencyOf" in part ? own.slice(1).filter(() => own[0]?.form === "decimal") : own;
}

/** With the name of its table in front. A field with several columns is empty when its first one is. */
function columnOf({ table, name }: Source, part: Part, form: Form = "id"): string {
  const [column] = columnsOf(table, part);
  if (column?.form !== form) {
    throw new TypeError(`The table ${table.name} has no column of the form ${form} for this field.`);
  }
  return `${name}.${column.name}`;
}
