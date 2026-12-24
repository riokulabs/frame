// The order of a list, and in which parts it is read (RFC 27 rules 16 to 18, 21 and 22, RFC 17 rule 16).
import { foldNumber } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Table } from "@unpublished/database";
import { type AnyCollection, collectionIn, hashOf, type Model } from "@unpublished/schema";
import { behind, type Condition, type Step } from "./behind.ts";
import { columnsOf } from "./columns.ts";
import type { LastRecord } from "./mark.ts";
import type { SortPart } from "./names.ts";
import type { ReadQuestion } from "./read-question.ts";

/** The table of a relation that the order goes over. */
export interface Joined {
  /** Its name in the statement. */
  readonly name: string;
  readonly table: Table;
  readonly relation: Ref;
  /** The column that points to it. */
  readonly from: string;
}
/** One statement of a page. */
export interface Half {
  readonly steps: readonly Step[];
  /** Only the records in which this column is empty, or is not. */
  readonly only?: { readonly column: string; readonly isEmpty: boolean };
  /** Only the records after the mark. */
  readonly behind?: Condition;
}
export interface Order {
  /** The values that a mark holds, one for each field of `sort`. */
  readonly marked: readonly Pick<Step, "column" | "form">[];
  readonly joined: readonly Joined[];
  /** One after the other, until the page is full. */
  readonly halves: readonly Half[];
}
export interface Sorted {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly collection: AnyCollection;
  readonly sort: readonly SortPart[];
  /** Whether the page begins with the first record. Otherwise nobody knows how many of the first half to skip. */
  readonly isFirst: boolean;
  /** The last record of the page before. */
  readonly after?: LastRecord;
}
interface Found extends Step {
  /** No two records have the same value. */
  readonly isUnique: boolean;
}

/** The number of the order of texts by their characters (RFC 21 rule 18). Another order gets another number. */
const textOrder = 1;

/** Another one as soon as a place in the list could mean something else (rule 24). */
export const orderMark = (model: Model, { collection, sort }: Pick<ReadQuestion, "collection" | "sort">): string => {
  const own = collectionIn(model, collection);
  const ranks = sort.map(
    ({ field, over }) => ranksOf(over ? collectionIn(model, over.collection) : own, field) ?? null,
  );
  return hashOf(JSON.stringify([textOrder, foldNumber, ranks]));
};

/** They have the order of the server in every index, and are never empty. */
const plainNames = ["id", "createdAt", "updatedAt"];

export function orderOf(sorted: Sorted): Order {
  const joined = joinedIn(sorted);
  const found = sorted.sort.map((part) => foundOf(sorted, joined, part));
  const at = found.findIndex(({ column }) => column === "t.id");
  const descending = found.at(-1)?.descending ?? false;
  const last: Step = { column: "t.id", form: "id", mayBeEmpty: false, descending, saysEmpty: false };
  // Behind the ID, nothing can decide any more.
  const steps: readonly Step[] = at < 0 ? [...found, last] : found.slice(0, at + 1);
  return { joined, marked: found, halves: halvesOf(sorted, steps, found[0]) };
}

function halvesOf({ isFirst, after }: Sorted, steps: readonly Step[], first: Found | undefined): readonly Half[] {
  // The index of a unique key ends with it, and has the order of the server.
  const own = first?.isUnique ? [{ ...first, saysEmpty: false }] : steps;
  const values = after && [...after.values, after.id];
  if (!first?.mayBeEmpty) {
    return [{ steps: own, ...(values && { behind: behind(own, values) }) }];
  }
  if (!isFirst) {
    return [{ steps }];
  }
  const { column, descending, isUnique } = first;
  const empty: Half = { steps: isUnique ? steps.slice(1) : steps, only: { column, isEmpty: true } };
  const others: Half = { steps: own, only: { column, isEmpty: false } };
  if (values === undefined) {
    return descending ? [others, empty] : [empty, others];
  }
  if (values[0] === null) {
    const rest: Half = { ...empty, behind: behind(steps.slice(1), values.slice(1)) };
    return descending ? [rest] : [rest, others];
  }
  // In this half the first field is never empty.
  const [, ...more] = own;
  const rest: Half = { ...others, behind: behind([{ ...first, mayBeEmpty: false }, ...more], values) };
  return descending ? [rest, empty] : [rest];
}

const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;

/** Each relation once, however many fields go over it. */
function joinedIn({ tables, collection, sort }: Sorted): Joined[] {
  const relations = new Map(sort.flatMap(({ over }) => (over === undefined ? [] : [[keyOf(over.relation), over]])));
  return [...relations.values()].map(({ relation, collection: related }, index) => ({
    ...{ name: `sort${index}`, table: tableOf(tables, related), relation },
    from: `t.${columnsOf(tableOf(tables, collection), relation)[0]?.name}`,
  }));
}

function foundOf({ model, tables, collection, sort }: Sorted, joined: readonly Joined[], part: SortPart): Found {
  const { field, over, descending } = part;
  const own = over === undefined ? collection : collectionIn(model, over.collection);
  const table = tableOf(tables, own);
  // A moment with its zone goes by the moment, which is its last column.
  const column = columnsOf(table, field).at(-1);
  if (column === undefined) {
    throw new TypeError(`Nobody knows what stands in the field ${part.name}.`);
  }
  const link = over && joined.find(({ relation }) => keyOf(relation) === keyOf(over.relation));
  const ranks = ranksOf(own, field);
  const isPlain = over === undefined && "system" in field && plainNames.includes(field.system);
  return {
    ...{
      column: `${link?.name ?? "t"}.${column.name}`,
      form: column.form,
      descending,
      saysEmpty: !isPlain,
      ...(ranks === undefined ? {} : { ranks }),
    },
    mayBeEmpty: over !== undefined || !column.required,
    isUnique:
      sort[0] === part &&
      over === undefined &&
      ranks === undefined &&
      table.keys.some(({ kind, columns: [, one, ...more] }) => kind === "uq" && one === column.name && !more.length),
  };
}

function ranksOf(collection: AnyCollection, part: SortPart["field"]): readonly string[] | undefined {
  if (!("id" in part && "fields" in collection)) {
    return undefined;
  }
  const field = collection.fields.find((one) => keyOf(one) === keyOf(part));
  return field?.type === "enum"
    ? field.options
    : field?.type === "state"
      ? field.states.map(({ id }) => id)
      : undefined;
}

function tableOf(tables: readonly Table[], collection: Ref): Table {
  const table = tables.find((one) => keyOf(one.collection) === keyOf(collection));
  if (table === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  return table;
}
