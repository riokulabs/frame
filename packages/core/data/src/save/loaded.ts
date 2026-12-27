// What a rule asks of one record that is there, read in one statement (RFC 24 rules 3 and 6).
import type { Rule } from "@unpublished/access";
import {
  type Item,
  type Loaded,
  needsOf,
  type Part,
  type Plain,
  type Related as RelatedTo,
  type Way,
} from "@unpublished/conditions";
import type { Forms } from "@unpublished/contracts";
import { type Session, type Table, whereOf } from "@unpublished/database";
import { columnsOf } from "../find/find.ts";

/** The names that the columns of a field have in the row. */
interface Columns {
  readonly names: readonly string[];
  readonly isAmount: boolean;
}

/** Nothing if there is no such record. */
export async function loadedFor(
  session: Session,
  tables: readonly Table[],
  { table, id, rule }: { readonly table: Table; readonly id: string; readonly rule: Rule },
): Promise<Loaded | undefined> {
  const plain = wholeOf(rule);
  const shape: Record<string, keyof Forms> = { id: "id" };
  const fields = new Map<string, Columns>();
  const columns = needsOf(plain).fields.flatMap((part, place) => {
    const own = columnsOf(table, part).map(({ name, form }, index) => ({ name, form, as: `value${place}_${index}` }));
    fields.set(keyOf(part), {
      names: own.map(({ as }) => as),
      isAmount: own.length === 2 && own[0]?.form === "decimal",
    });
    for (const { as, form } of own) {
      shape[as] = form;
    }
    return own.map(({ name, as }) => `t.${name} as ${as}`);
  });
  const related = new Map(relatedIn(plain).map((one) => [askedOf(one.relation, one.some), one]));
  const flags = [...related].map(([key, one], index) => ({ key, one, as: `related${index}` }));
  for (const { as } of flags) {
    shape[as] = "boolean";
  }
  const at = { tables, collection: table.collection, name: "t" };
  const [row] = await session.rows(
    session.build
      .selectFrom(`${table.name} as t`)
      .select(["t.id", ...columns])
      .select(({ and }) => flags.map(({ one, as }) => and([whereOf(at, one, rule.params)]).as(as)))
      .where("t.workspace_id", "=", session.workspaceId)
      .where("t.id", "=", id),
    shape,
  );
  return row && loadedOf(row, fields, new Map(flags.map(({ key, as }) => [key, as])));
}

/** All conditions of a rule, to see what they ask for. */
export const wholeOf = ({ sides, must }: Rule): Plain => ({
  and: [...sides.flatMap(({ parts }) => parts.map(({ before }) => before)), ...must.map((one) => one.must)],
});
const keyOf = (part: Part) => JSON.stringify(part);
export const askedOf = (relation: Way, some: Plain) => JSON.stringify([relation, some]);

export type Related = RelatedTo & { readonly some: Plain };
export const wayOf = ({ relation, collection, several }: RelatedTo): RelatedTo => ({
  ...{ relation, collection },
  ...(several && { several }),
});

/** Each question about related records, with its condition. That none fits is the opposite of the same question. */
export function relatedIn(plain: Plain): Related[] {
  if ("relation" in plain) {
    const some = "some" in plain ? plain.some : plain.none;
    return some === undefined ? [] : [{ ...wayOf(plain), some }];
  }
  const inside = "and" in plain ? plain.and : "or" in plain ? plain.or : [];
  return inside.flatMap(relatedIn);
}

function loadedOf(
  row: Readonly<Record<string, unknown>>,
  fields: ReadonlyMap<string, Columns>,
  related: ReadonlyMap<string, string>,
): Loaded {
  const given = <T>(found: T | undefined): T => {
    if (found === undefined) {
      throw new TypeError("A rule asks for something that was not loaded.");
    }
    return found;
  };
  return {
    value(part: Part) {
      const { names, isAmount } = given(fields.get(keyOf(part)));
      const [first = null, second = null] = names.map((as) => row[as]);
      // A period and a time with a zone are only asked whether they are empty.
      return (isAmount && first !== null ? { amount: first, currency: second } : first) as Item | null;
    },
    // An empty answer is no yes.
    has: (relation, some) => row[given(related.get(askedOf(relation, some)))] === true,
  };
}
