// What code writes shorter than a question from outside: `include: { customer: true }`, and in it the short condition.
import { collectionIn, entriesOf, type Model } from "@unpublished/schema";
import { most } from "./limits.ts";
import { includableIn } from "./several-links.ts";
import { longWhereOf } from "./where-of-values.ts";

/** As a question from outside says it. What is wrong in it stays as it is, for whoever reads the question. */
export function longIncludeOf(model: Model, from: string, include: unknown, level = 0): unknown {
  const given = entriesOf(include);
  // One that is too deep is refused, so nobody looks into it.
  if (given === undefined || level === most.levels) {
    return include;
  }
  const collection = [...model.collections, ...model.core].find(({ name }) => name === from);
  const relations = new Map((collection ? includableIn(model, collection) : []).map((one) => [one.name, one]));
  const long = [...given].map(([name, asked]) => {
    const relation = relations.get(name);
    if (asked === true) {
      return [name, {}];
    }
    const inside = entriesOf(asked);
    if (relation === undefined || inside === undefined) {
      return [name, asked];
    }
    const { name: target } = collectionIn(model, relation.collection);
    return [
      name,
      {
        ...Object.fromEntries(inside),
        ...(inside.has("where") && { where: longWhereOf(model, target, inside.get("where")) }),
        ...(inside.has("include") && { include: longIncludeOf(model, target, inside.get("include"), level + 1) }),
      },
    ];
  });
  return Object.fromEntries(long);
}
