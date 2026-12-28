// The statement of a list: which records come, their columns, and which grants fit each of them (RFC 27 rules 5, 12, 14,
// 16 to 19, 21, 22, 39 and 44).
import type { Part as Granted, Rule } from "@unpublished/access";
import { type Checked, type Part, type Plain, plainOf } from "@unpublished/conditions";
import type { Forms, Json, Ref } from "@unpublished/contracts";
import {
  asItIs,
  columnAs,
  evenCount,
  held,
  type ParamSlots,
  type Session,
  type Slot,
  type SlotOf,
  stored,
  type Table,
  TooManyValues,
  whereOf,
} from "@unpublished/database";
import type { AnyCollection, Field, Model } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import type { Guess } from "../who/who.ts";
import type { Condition } from "./behind.ts";
import { columnsOf } from "./columns.ts";
import { tooLargeWith } from "./limits.ts";
import type { LastRecord } from "./mark.ts";
import { fieldsOf, keyOf, type SortPart } from "./names.ts";
import { type Half, type Joined, orderOf } from "./order.ts";
import { linkTableIn } from "./several-links.ts";
import { isZero, type SlotsOfList, slotsIn, splitOf, type TextOfList, type ValuesOfList } from "./values-apart.ts";
import { askWho, whoOf, withoutWho } from "./with-who.ts";

export interface Listed {
  readonly model: Model;
  readonly collection: AnyCollection;
  readonly tables: readonly Table[];
  /** The one of this collection. */
  readonly table: Table;
  /** For reading it. */
  readonly rule: Rule;
  /** What the question asks for. Absent: all that may be read. */
  readonly where?: Checked;
  /** Which records of a related collection count: those that each bearer may read. */
  readonly readable: (related: Ref) => Plain;
  /** Absent: every field. */
  readonly select?: readonly Part[];
  /** Of the fields with several links, only these are in the answer or in `restricted`. Absent: all of them. */
  readonly links?: readonly Ref[];
  readonly sort: readonly SortPart[];
  /** Absent: every record that the rule shows. */
  readonly ids?: readonly string[];
  readonly limit: number;
  readonly offset: number;
  /** The last record of the page before. */
  readonly after?: LastRecord;
  /** The rule is that of these roles. The answer says whether whoever asks has them. */
  readonly guess?: Guess;
  /**
   * "short": in the place of a text with more than `bytes`, its size. "long": only the texts with more. Absent: each text. One that
   * whoever asks may not read never comes, and neither does its size.
   */
  readonly texts?: { readonly only: "short" | "long"; readonly bytes: number };
}

/** Of a list whose size somebody else decides, or whose records are only counted or added up. */
export type Unlimited = Omit<Listed, "limit" | "offset">;

/** A field of the answer. */
export interface Wanted {
  readonly name: string;
  /** Absent for one of the system, which every grant covers. */
  readonly field?: Field;
  /** The names that its columns have in the rows. None if nobody who asks could ever read it. */
  readonly columns: readonly string[];
  /** For each bearer, the grants of which one has to fit the record: the columns that say so. Empty: it always comes. */
  readonly needs: readonly (readonly string[])[];
  /** For a relation: the column that says whether each bearer may read the target. Absent: nobody can read it. */
  readonly target?: string;
  /** For a text of which only the size may come: its column. */
  readonly size?: string;
}
export type Values = Readonly<Record<string, Forms[keyof Forms] | null>>;

const isAlways = (plain: Plain) => "and" in plain && plain.and.length === 0;

/** One more record than the limit, so that the answer can say whether there are more. */
export async function readRows(session: Session, listed: Listed) {
  const { limit, guess } = listed;
  const { form, given, textOf } = splitOf(listed);
  const rows: Values[] = [];
  const {
    about,
    count,
    rows: rowsOfHalf,
  } = named(listed, () => session.prepared({ form, given, make: (slotOf) => builtFrom(session, textOf(), slotOf) }));
  const { wanted, shape, places } = about;
  for (let half = 0; half < count && rows.length <= limit; half += 1) {
    const now = rows.length === 0 ? given : { ...given, limit: limit + 1 - rows.length };
    const found: readonly Values[] = await named(listed, () => rowsOfHalf(half, now, shape));
    rows.push(...(guess === undefined ? found : withoutWho(guess, found)));
  }
  if (rows.length === 0 && guess !== undefined) {
    // The next statement is in the same transaction.
    await askWho(session, guess);
  }
  const end = rows.length > limit ? rows[limit - 1] : undefined;
  const last = end && { values: places.map((as) => end[as] ?? null), id: String(end["id"]) };
  return { wanted, rows, ...(last && { last }) };
}

/** One statement for each half of the order, and what their rows mean. */
function builtFrom(session: Session, text: TextOfList, slotOf: SlotOf<ValuesOfList>) {
  const slots = slotsIn(text, slotOf);
  const isFirst = slots.offset.ask(isZero);
  const { joined, halves, marked } = orderOf({ ...text, isFirst, ...(slots.mark && { mark: slots.mark }) });
  const given = givenIn(text);
  const places = marked.map(({ column, form }, index) => ({ column, form, as: `place${index}` }));
  const shape: Readonly<Record<string, keyof Forms>> = {
    ...given.shape,
    ...Object.fromEntries(places.map(({ as, form }) => [as, form])),
    ...(slots.asker && { who: "json" }),
  };
  const columns = [...given.columns, ...places.map(({ column, as }) => columnAs(column, as))];
  const statements = halves.map((half) => {
    const query = half.steps
      .map((step) => orderedBy(session, step))
      .reduce(
        (all, { value, direction }) => all.orderBy(value, direction),
        selectionOf(session, text, slots, { ...given, columns, joined, half }),
      )
      .limit(slots.limit.send(asItIs))
      .offset(slots.offset.send(asItIs));
    // A row says who asks.
    return slots.asker === undefined ? query : query.select(whoOf(session, slots.asker));
  });
  return { statements, about: { wanted: given.wanted, shape, places: places.map(({ as }) => as) } };
}

/** The relation that leads to the page, and the records of the page. */
export interface Link {
  readonly field: Ref;
  /** Of a field with several links: whether the records of the page have it, or are what it points to. */
  readonly through?: { readonly holder: Ref; readonly isOwn: boolean };
  readonly ids: readonly string[];
  /** For each of the records. Absent: all. */
  readonly limit: number | undefined;
  /** All lists together give no more rows. Absent: their own limits see to that. */
  readonly rows?: number;
}

/**
 * For each of these records, one more than the limit, in the order of the question. `parent` says to which one a row
 * belongs. The rights and the condition stand in the inner query, so nothing that is hidden takes a place. Without
 * a limit, all come.
 */
export async function readSeveral(session: Session, listed: Unlimited, { field, through, ids, limit, rows }: Link) {
  const { table } = listed;
  // Two halves would be two statements, so all stand in one order.
  const { joined, halves } = orderOf({ ...listed, isFirst: false });
  const by = conditionsOf(listed);
  const [link] = through === undefined ? columnsOf(table, field) : [{ name: through.isOwn ? "record" : "target" }];
  const [half] = halves;
  if (link === undefined || half === undefined) {
    throw new TypeError("Nobody knows which records belong to each one of the page.");
  }
  const { wanted, shape, ...given } = givenIn(listed);
  const from = through === undefined ? `t.${link.name}` : `links.${link.name}`;
  const other = through?.isOwn === true ? "links.target" : "links.record";
  const all = selectionOf(session, listed, by, { ...given, joined, half });
  const own = (
    through === undefined
      ? all
      : all.innerJoin(`${linkTableIn(listed.tables, { holder: through.holder, field }).name} as links`, (join) =>
          join.onRef("links.workspace_id", "=", "t.workspace_id").onRef(other, "=", "t.id"),
        )
  )
    .select(`${from} as parent`)
    .where(from, "in", ids);
  if (limit === undefined) {
    const query = half.steps
      .map((step) => orderedBy(session, step))
      .reduce((sorted, { value, direction }) => sorted.orderBy(value, direction), own)
      .$if(rows !== undefined, (list) => list.limit(rows ?? 0));
    return { wanted, rows: await rowsOf(session, listed, query, { ...shape, parent: "id" }) };
  }
  const numbered = own.select(({ fn }) =>
    fn
      .agg<number>("row_number")
      .over((over) =>
        half.steps
          .map((step) => orderedBy(session, step))
          .reduce((all, { value, direction }) => all.orderBy(value, direction), over.partitionBy(from)),
      )
      .as("place"),
  );
  const names = [...Object.keys(shape), "parent"];
  const query = session.build
    .selectFrom(numbered.as("numbered"))
    .select(names)
    .where("place", "<=", limit + 1)
    .orderBy("place")
    .$if(rows !== undefined, (list) => list.limit(rows ?? 0));
  return { wanted, rows: await rowsOf(session, listed, query, { ...shape, parent: "id" }) };
}

async function rowsOf(
  session: Session,
  { where }: Pick<Listed, "where">,
  query: Parameters<Session["rows"]>[0],
  shape: Readonly<Record<string, keyof Forms>>,
): Promise<readonly Values[]> {
  return named({ where }, () => session.rows(query, shape));
}

/** A statement with too many values is refused before it is sent. */
function named<T>({ where }: { readonly where?: Checked | undefined }, build: () => T): T {
  try {
    return build();
  } catch (error) {
    throw error instanceof TooManyValues
      ? new RaisedDataError("data.query_too_large", tooLargeWith(where?.condition))
      : error;
  }
}

/** The fields of the question that can hold a long text. */
export const textsIn = (listed: Unlimited): readonly Part[] =>
  fieldsOf(listed)
    .filter(isText)
    .map(({ part }) => part);
const isText = ({ field }: { readonly field: Field | undefined }) => field?.type === "text";

interface TextColumn {
  readonly column: string;
  readonly as: string;
  /** Of each bearer, one has to fit the record. */
  readonly grants: readonly (readonly Granted[])[];
}

/** What the statement gives, and what it means. */
function givenIn(
  listed: Pick<TextOfList, "table" | "tables" | "rule" | "readable" | "texts" | "collection" | "select" | "links">,
) {
  const { table, rule } = listed;
  const shape: Record<string, keyof Forms> = { id: "id", version: "integer" };
  const flags = new Map<Granted, string>();
  /** The column that says whether this grant fits. */
  const flagOf = (grant: Granted) => {
    const flag = flags.get(grant) ?? `grant${flags.size}`;
    flags.set(grant, flag);
    shape[flag] = "boolean";
    return flag;
  };
  const targets: { readonly plain: Plain; readonly flag: string }[] = [];
  const targetOf = (field: Field | undefined) => {
    const plain = field && targetIn(listed, field);
    if (plain === undefined) {
      return {};
    }
    const flag = `target${targets.length}`;
    targets.push({ plain, flag });
    shape[flag] = "boolean";
    return { target: flag };
  };
  const columns: ReturnType<typeof columnAs>[] = [];
  const texts: TextColumn[] = [];
  const wanted = fieldsOf(listed).map(({ name, part, field }): Wanted => {
    const needs = field === undefined ? [] : needsOf(rule, field, flagOf);
    const isHidden = needs.some((grants) => grants.length === 0);
    const own = isHidden ? [] : columnsOf(table, part);
    const names = own.map(({ name: column, form }) => {
      const as = `value${columns.length + texts.length}`;
      if (field !== undefined && isText({ field }) && (listed.texts !== undefined || needs.length > 0)) {
        texts.push({ column: `t.${column}`, as, grants: needsOf(rule, field, (grant) => grant) });
      } else {
        columns.push(columnAs(`t.${column}`, as));
      }
      shape[as] = form;
      return as;
    });
    const [text] = names;
    const size = listed.texts?.only === "short" && text !== undefined && isText({ field }) ? `${text}size` : undefined;
    if (size !== undefined) {
      shape[size] = "integer";
    }
    const target = isHidden ? {} : targetOf(field);
    return {
      ...{ name, columns: names, needs },
      ...(field === undefined ? {} : { field }),
      ...target,
      ...(size !== undefined && { size }),
    };
  });
  return { shape, flags, targets, columns, texts, wanted };
}
type Given = Pick<ReturnType<typeof givenIn>, "columns" | "texts" | "flags" | "targets"> & {
  joined: readonly Joined[];
  half: Half;
};

/** How many there are, on all pages together. With `most`, the server stops there. */
export async function countRows(session: Session, listed: Unlimited, most?: number): Promise<number> {
  const shown = shownIn(session, listed, conditionsOf(listed)).select("t.id");
  const counted = most === undefined ? shown : shown.limit(most);
  const query = session.build.selectFrom(counted.as("counted")).select(({ fn }) => fn.countAll().as("count"));
  const [row] = await rowsOf(session, listed, query, { count: "integer" });
  return Number(row?.["count"]);
}

/** The sum of a column. With `currency`, a column too, there is one row for each value in it. */
export async function sumRows(
  session: Session,
  listed: Unlimited,
  { value, currency }: { readonly value: string; readonly currency?: string | undefined },
): Promise<readonly Values[]> {
  const sums = shownIn(session, listed, conditionsOf(listed)).select(({ fn }) => fn.sum(`t.${value}`).as("total"));
  if (currency === undefined) {
    return rowsOf(session, listed, sums, { total: "decimal" });
  }
  const each = `t.${currency}`;
  const query = sums.select(`${each} as currency`).where(each, "is not", null).groupBy(each);
  return rowsOf(session, listed, query, { total: "decimal", currency: "text" });
}

/** What the conditions of a statement compare with. */
interface Conditions {
  readonly params: Rule["params"] | ParamSlots;
  /** What the question asks for. */
  readonly where: Plain;
}
/** For a statement that is not prepared. */
const conditionsOf = ({ rule, where, readable, texts }: Unlimited): Conditions & Pick<SlotsOfList, "bytes"> => ({
  params: rule.params,
  where: where === undefined ? { and: [] } : plainOf(where, readable),
  ...(texts && { bytes: held(texts.bytes) }),
});

type Selected = Pick<TextOfList, "tables" | "table" | "rule" | "readable">;
/** The records that whoever asks may see and wants to. A list, its count and a sum all begin here (rule 27). */
function shownIn(session: Session, { tables, table, rule }: Selected, { params, where }: Conditions) {
  const at = { tables, collection: table.collection, name: "t" };
  return (
    session.build
      .selectFrom(`${table.name} as t`)
      .where("t.workspace_id", "=", session.workspaceId)
      .where(whereOf(at, rule.where, params))
      // The rules of related records stand inside. They are those of the same people, so their params are the same.
      .where(whereOf(at, where, params))
  );
}

/** Which records come, with their columns, and in no order yet. */
function selectionOf(
  session: Session,
  text: Selected & Pick<TextOfList, "texts">,
  by: Conditions & Pick<SlotsOfList, "ids" | "bytes">,
  { columns, texts, flags, targets, joined, half }: Given,
) {
  const { tables, table, readable, texts: which } = text;
  const { params, ids, bytes } = by;
  const at = { tables, collection: table.collection, name: "t" };
  let query = shownIn(session, text, by)
    .select(["t.id", "t.version", ...columns])
    // Only what there is: Kysely builds something for an empty list too, and most lists have none of these.
    .$if(texts.length > 0, (all) =>
      // The text, and the size of one that is too long, each only for a record of which whoever asks may read it.
      all.select((build) => {
        const mayRead = ({ grants }: TextColumn) =>
          grants.map((some) => build.or(some.map(({ before }) => whereOf(at, before, params))));
        const textOf = (text: TextColumn, fits: ReturnType<typeof mayRead>) =>
          build
            .case()
            .when(build.and([...mayRead(text), ...fits]))
            .then(build.ref(text.column))
            .end()
            .as(text.as);
        return texts.flatMap((text) => {
          if (which === undefined || bytes === undefined) {
            return [textOf(text, [])];
          }
          const size = build.fn<number>("octet_length", [text.column]);
          const isLong = build(size, ">", bytes.send(asItIs));
          if (which.only === "long") {
            return [textOf(text, [isLong])];
          }
          const sizeOfLong = build
            .case()
            .when(build.and([...mayRead(text), isLong]))
            .then(size)
            .end();
          return [textOf(text, [build(size, "<=", bytes.send(asItIs))]), sizeOfLong.as(`${text.as}size`)];
        });
      }),
    )
    .$if(flags.size > 0, (all) =>
      all.select(({ and }) => [...flags].map(([grant, flag]) => and([whereOf(at, grant.before, params)]).as(flag))),
    )
    .$if(targets.length > 0, (all) =>
      all.select(({ and }) => targets.map(({ plain, flag }) => and([whereOf(at, plain, params)]).as(flag))),
    );
  if (ids !== undefined) {
    query = query.where("t.id", "in", eachOf(ids));
  }
  for (const { name, table: related, relation, from } of joined) {
    // One that is hidden is not joined, so its fields are empty like those of none (rule 17).
    const isReadable = whereOf(
      { ...at, collection: related.collection, name },
      relation === undefined ? { and: [] } : readable(related.collection),
      params,
    );
    query = query.leftJoin(`${related.name} as ${name}`, (join) =>
      join.onRef(`${name}.workspace_id`, "=", "t.workspace_id").onRef(`${name}.id`, "=", from).on(isReadable),
    );
  }
  if (half.only !== undefined) {
    query = query.where(half.only.column, half.only.isEmpty ? "is" : "is not", null);
  }
  const { behind } = half;
  if (behind !== undefined) {
    query = query.where((build) => {
      const written = (condition: Condition): ReturnType<typeof whereOf> => {
        if ("and" in condition) {
          return build.and(condition.and.map(written));
        }
        if ("or" in condition) {
          return condition.or.length === 0 ? build.lit(false) : build.or(condition.or.map(written));
        }
        const column = build.ref(condition.column);
        if ("isEmpty" in condition) {
          return build(column, condition.isEmpty ? "is" : "is not", null);
        }
        if ("values" in condition) {
          return condition.values.length === 0 ? build.lit(false) : build(column, condition.op, condition.values);
        }
        return build(column, condition.op, condition.value.send(sentAs(condition.form)));
      };
      return written(behind);
    });
  }
  return query;
}

/** One place for each of them. The last one comes again until there are 1, 2, 4 and so on. */
function eachOf(ids: Slot<readonly string[]>) {
  const count = ids.ask(({ length }) => evenCount(length));
  return Array.from({ length: count }, (_, index) => ids.send((all) => all[index] ?? all.at(-1) ?? ""));
}

/** For `orderBy`, of a list as of a `row_number`. */
function orderedBy(session: Session, { column, ranks = [], descending, saysEmpty }: Half["steps"][number]) {
  return {
    value: ranks.length === 0 ? session.build.dynamic.ref(column) : rankOf(session, column, ranks),
    direction: saysEmpty ? session.emptyLowest(descending) : descending ? ("desc" as const) : ("asc" as const),
  };
}

function rankOf({ build }: Session, column: string, [first = "", ...others]: readonly string[]) {
  const begun = build.case().when(column, "=", first).then(rankText(0));
  const known = others.reduce((cases, one, index) => cases.when(column, "=", one).then(rankText(index + 1)), begun);
  // One that the model does not have comes last. An empty one stays empty.
  return known
    .when(column, "is not", null)
    .then(rankText(others.length + 1))
    .end();
}

/** A mark holds what a row gave, so its values have the forms that rows have. */
const sentAs =
  (form: keyof Forms) =>
  (value: Json): string | number | boolean | null | ReturnType<typeof stored> => {
    if (form === "datetime" || form === "bigint" || form === "decimal") {
      return stored(form, String(value));
    }
    if (typeof value === "object" && value !== null) {
      throw new TypeError("Nobody can sort by a list or an object.");
    }
    return value;
  };

/** PostgreSQL takes a number that is sent apart for a text here, so all have the same length. */
const rankText = (rank: number) => String(rank).padStart(6, "0");

/** Whether the target is there and each bearer may read it. */
function targetIn({ tables, readable }: Pick<Listed, "tables" | "readable">, field: Field): Plain | undefined {
  if (field.type !== "relation" || "many" in field) {
    return undefined;
  }
  const { owner, id, target } = field;
  return tables.some(({ collection }) => keyOf(collection) === keyOf(target))
    ? { relation: { to: { owner, id } }, collection: target, some: readable(target) }
    : undefined;
}

/** Only grants that decide about it: where each one of a bearer covers the field, one of them fits every record that comes. */
function needsOf<T>({ sides }: Pick<Rule, "sides">, field: Ref, flagOf: (grant: Granted) => T): T[][] {
  return sides.flatMap(({ parts }) => {
    const covering = parts.filter(({ fields }) => fields.has(keyOf(field)));
    const isCertain = parts.length > 0 && covering.length === parts.length;
    return isCertain || covering.some(({ before }) => isAlways(before)) ? [] : [covering.map(flagOf)];
  });
}
