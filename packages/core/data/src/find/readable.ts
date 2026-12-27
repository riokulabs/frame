// Whether each field that decides which records come, or in which order, is readable on all of them (RFC 27 rule 13).
import { isDeepStrictEqual } from "node:util";
import type { Access, Principal } from "@unpublished/access";
import { askedOfRelated, type CheckedCondition, type Part, type Way } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { collectionIn, comparedIn, type Model, placeIn, relationsOf } from "@unpublished/schema";
import type { SortPart } from "./names.ts";
import type { ReadQuestion } from "./read-question.ts";

export interface Readers {
  readonly model: Model;
  readonly access: Pick<Access, "everywhere">;
  /** All of them have to be allowed. */
  readonly principals: readonly Principal[];
}
/** A field of an order, a group or a total. */
export type FieldUse = Pick<SortPart, "name" | "field" | "over">;
export interface Unreadable {
  /** Such as `sort` or `include.customer.where`. */
  readonly place: string;
  /** As it was asked for, such as `team.name`. It is no secret, only what is in it. */
  readonly name: string;
}

/** A field with every relation that leads to it. */
interface Use {
  readonly name: string;
  readonly needs: readonly { readonly collection: Ref; readonly field: Part }[];
}

/**
 * Each field that keeps the question from being answered, once for each place, in the order of `where`, `sort` and
 * `include`. Otherwise the choice or the order of the records would tell what is in a field that is hidden.
 *
 * An `include` from the other side shows which records point here, so it needs their relation field (rule 15). A relation
 * of the collection itself is hidden in each record in place of that.
 */
export function unreadableOf(readers: Readers, question: ReadQuestion, place = ""): Unreadable[] {
  const { collection, where, sort, include } = question;
  const inWhere = where === undefined ? [] : usesIn(readers.model, collection, where.condition);
  const at = (key: string, names: readonly string[]) => names.map((name) => ({ place: placeIn(place, key), name }));
  return [
    ...at("where", refusedIn(readers, inWhere)),
    ...at("sort", unreadableIn(readers, collection, sort)),
    ...include.flatMap(({ name, relation, question: inside }) => [
      ...at("include", refusedIn(readers, "from" in relation ? [{ name, needs: [relation.from] }] : [])),
      ...unreadableOf(readers, inside, placeIn(placeIn(place, "include"), name)),
    ]),
  ];
}

/** The names of those that keep an order, a group or a total from being given. */
export const unreadableIn = (readers: Readers, collection: Ref, uses: readonly FieldUse[]): string[] =>
  refusedIn(
    readers,
    uses.map(({ name, field, over }) => ({
      name,
      needs:
        over === undefined
          ? [{ collection, field }]
          : [
              { collection, field: over.relation },
              { collection: over.collection, field },
            ],
    })),
  );

function refusedIn({ access, principals }: Readers, uses: readonly Use[]): string[] {
  const refused = uses.filter(({ needs }) =>
    needs.some(({ collection, field }) => !access.everywhere(principals, collection, field)),
  );
  return [...new Set(refused.map(({ name }) => name))];
}

/** Every field of a condition, wherever it stands, also below `not`: what is left out tells as much. */
function usesIn(model: Model, collection: Ref, condition: CheckedCondition): Use[] {
  if ("and" in condition || "or" in condition) {
    return ("and" in condition ? condition.and : condition.or).flatMap((one) => usesIn(model, collection, one));
  }
  if ("not" in condition) {
    return usesIn(model, collection, condition.not);
  }
  if ("field" in condition) {
    const { field } = condition;
    const name = comparedIn(collectionIn(model, collection)).find(({ part }) => isDeepStrictEqual(part, field))?.name;
    return [{ name: name ?? "", needs: [{ collection, field }] }];
  }
  const { relation, collection: related } = condition;
  const [, asked] = askedOfRelated(condition);
  const name = relationsOf(model, collectionIn(model, collection)).find(({ part }) =>
    isDeepStrictEqual(part, relation),
  );
  const link: Use = { name: name?.name ?? "", needs: [linkOf(collection, relation)] };
  const inside = usesIn(model, related, asked);
  // Without a field behind it, it still tells whether there is a related record.
  return inside.length === 0
    ? [link]
    : inside.map((use) => ({ name: `${link.name}.${use.name}`, needs: [...link.needs, ...use.needs] }));
}

/** From the other side, it is a field of the records that point here. */
const linkOf = (collection: Ref, way: Way): Use["needs"][number] =>
  "to" in way ? { collection, field: way.to } : way.from;
