// The statement of a list: which records come, their columns, and which grants fit each of them (RFC 27 rules 5, 12, 14,
// 16 to 19, 21, 22 and 44).
import type { Part as Granted, Rule } from "@unpublished/access";
import { type Checked, type CheckedCondition, type Part, type Plain, plainOf } from "@unpublished/conditions";
import type { Forms, Json, Ref } from "@unpublished/contracts";
import { maximumValues, type Session, stored, type Table, whereOf } from "@unpublished/database";
import type { AnyCollection, Field, Model } from "@unpublished/schema";
import { DataError } from "../error.ts";
import type { Condition } from "./behind.ts";
import { columnsOf } from "./columns.ts";
import type { LastRecord } from "./mark.ts";
import { namesIn, type SortPart } from "./names.ts";
import { type Half, type Joined, orderOf } from "./order.ts";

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
  readonly sort: readonly SortPart[];
  /** Absent: every record that the rule shows. */
  readonly ids?: readonly string[];
  readonly limit: number;
  readonly offset: number;
  /** The last record of the page before. */
  readonly after?: LastRecord;
}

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
}
export type Values = Readonly<Record<string, Forms[keyof Forms] | null>>;

const alwaysThere = ["id", "version"];
const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;
const isAlways = (plain: Plain) => "and" in plain && plain.and.length === 0;

/** One more record than the limit, so that the answer can say whether there are more. */
export async function readRows(session: Session, listed: Listed) {
  const { limit, offset } = listed;
  const { joined, halves, marked } = orderOf({ ...listed, isFirst: offset === 0 });
  const given = givenIn(listed);
  const places = marked.map(({ column, form }, index) => ({ column, form, as: `place${index}` }));
  const shape = { ...given.shape, ...Object.fromEntries(places.map(({ as, form }) => [as, form])) };
  const columns = [...given.columns, ...places.map(({ column, as }) => `${column} as ${as}`)];
  const rows: Values[] = [];
  for (const half of halves) {
    const missing = limit + 1 - rows.length;
    if (missing > 0) {
      const query = statementOf(session, listed, { ...given, columns, joined, half })
        .limit(missing)
        .offset(offset);
      if (query.compile().parameters.length > maximumValues) {
        throw new DataError("data.query_too_large", tooLarge(listed.where?.condition));
      }
      rows.push(...(await session.rows(query, shape)));
    }
  }
  const end = rows.length > limit ? rows[limit - 1] : undefined;
  const last = end && { values: places.map(({ as }) => end[as] ?? null), id: String(end["id"]) };
  return { wanted: given.wanted, rows, ...(last && { last }) };
}

/** What the statement gives, and what it means. */
function givenIn(listed: Listed) {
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
  const columns: string[] = [];
  const wanted = fieldsOf(listed).map(({ name, part, field }): Wanted => {
    const needs = field === undefined ? [] : needsOf(rule, field, flagOf);
    const isHidden = needs.some((grants) => grants.length === 0);
    const own = isHidden ? [] : columnsOf(table, part);
    const names = own.map(({ name: column, form }) => {
      const as = `value${columns.length}`;
      columns.push(`t.${column} as ${as}`);
      shape[as] = form;
      return as;
    });
    const target = isHidden ? {} : targetOf(field);
    return { ...{ name, columns: names, needs }, ...(field === undefined ? {} : { field }), ...target };
  });
  return { shape, flags, targets, columns, wanted };
}
type Given = Pick<ReturnType<typeof givenIn>, "columns" | "flags" | "targets"> & {
  joined: readonly Joined[];
  half: Half;
};

function statementOf(session: Session, listed: Listed, { columns, flags, targets, joined, half }: Given) {
  const { tables, table, rule, where, readable, ids } = listed;
  const at = { tables, collection: table.collection, name: "t" };
  let query = session.build
    .selectFrom(`${table.name} as t`)
    .select(["t.id", "t.version", ...columns])
    .select(({ and }) => [...flags].map(([grant, flag]) => and([whereOf(at, grant.before, rule.params)]).as(flag)))
    .select(({ and }) => targets.map(({ plain, flag }) => and([whereOf(at, plain, rule.params)]).as(flag)))
    .where("t.workspace_id", "=", session.workspaceId)
    .where(whereOf(at, rule.where, rule.params))
    // The rules of related records stand inside. They are those of the same people, so their params are the same.
    .where(whereOf(at, where === undefined ? { and: [] } : plainOf(where, readable), rule.params))
    .$if(ids !== undefined, (all) => all.where("t.id", "in", ids ?? []));
  for (const { name, table: related, relation, from } of joined) {
    // One that is hidden is not joined, so its fields are empty like those of none (rule 17).
    const isReadable = whereOf(
      { ...at, collection: related.collection, name },
      relation === undefined ? { and: [] } : readable(related.collection),
      rule.params,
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
        return build(column, condition.op, sent(condition.form, condition.value));
      };
      return written(behind);
    });
  }
  for (const { column, ranks = [], descending, saysEmpty } of half.steps) {
    query = query.orderBy(
      ({ ref, val, ...build }) => {
        const own = ref(column);
        const [first, ...others] = ranks.map((saved, index) => [saved, rankText(index)] as const);
        if (first === undefined) {
          return own;
        }
        const begun = build.case().when(own, "=", first[0]).then(val(first[1]));
        const known = others.reduce((cases, [saved, rank]) => cases.when(own, "=", saved).then(val(rank)), begun);
        // One that the model does not have comes last. An empty one stays empty.
        return known
          .when(own, "is not", null)
          .then(val(rankText(ranks.length)))
          .end();
      },
      saysEmpty ? session.emptyLowest(descending) : descending ? "desc" : "asc",
    );
  }
  return query;
}

/** A mark holds what a row gave, so its values have the forms that rows have. */
const sent = (form: keyof Forms, value: Json) =>
  form === "datetime" || form === "bigint" || form === "decimal" ? stored(form, String(value)) : value;

/** PostgreSQL takes a number that is sent apart for a text here, so all have the same length. */
const rankText = (rank: number) => String(rank).padStart(6, "0");

/** Whether the target is there and each bearer may read it. */
function targetIn({ tables, readable }: Listed, field: Field): Plain | undefined {
  if (field.type !== "relation" || "many" in field) {
    return undefined;
  }
  const { owner, id, target } = field;
  return tables.some(({ collection }) => keyOf(collection) === keyOf(target))
    ? { relation: { to: { owner, id } }, collection: target, some: readable(target) }
    : undefined;
}

function fieldsOf({ collection, select }: Listed) {
  const own = new Map(collection.fields.map((field) => [keyOf(field), field] as const));
  const isWanted = (part: Part) =>
    select === undefined || select.some((one) => JSON.stringify(one) === JSON.stringify(part));
  return [...namesIn(collection)].flatMap(([name, { part }]) => {
    if (alwaysThere.includes(name) || !isWanted(part)) {
      return [];
    }
    const field = "id" in part ? own.get(keyOf(part)) : undefined;
    if (field === undefined && !("system" in part)) {
      throw new TypeError(`Nobody knows what stands in the field ${name}.`);
    }
    return [{ name, part, field }];
  });
}

/** Only grants that decide about it: where each one of a bearer covers the field, one of them fits every record that comes. */
function needsOf({ sides }: Rule, field: Ref, flagOf: (grant: Granted) => string): string[][] {
  return sides.flatMap(({ parts }) => {
    const covering = parts.filter(({ fields }) => fields.has(keyOf(field)));
    const isCertain = parts.length > 0 && covering.length === parts.length;
    return isCertain || covering.some(({ before }) => isAlways(before)) ? [] : [covering.map(flagOf)];
  });
}

/** Its own size only. How large the rules are is not for whoever asks (RFC 22 rule 39). */
function tooLarge(condition: CheckedCondition = { and: [] }): string {
  const sizes = sizesIn(condition);
  const values = sizes.reduce((sum, size) => sum + size, 0);
  return `This question has ${sizes.length} comparisons and ${values} values in lists. Together with the access rules, that is too large.`;
}

/** For each comparison, how many values its list has. */
function sizesIn(condition: CheckedCondition): number[] {
  if ("form" in condition) {
    return ["value" in condition && Array.isArray(condition.value) ? condition.value.length : 0];
  }
  const { relation: _relation, collection: _collection, ...parts } = { relation: 0, collection: 0, ...condition };
  return Object.values(parts).flat().flatMap(sizesIn);
}
