// What else a delete deletes and changes, because the schema says so, and what a restored record brings back with it
// (RFC 14 rules 32 and 67).
import type { CatalogAction } from "@unpublished/contracts";
import type { Collection, Model, Ref } from "@unpublished/schema";

/** A relation that does something when the record is deleted that it points to. */
interface Follower {
  readonly target: string;
  readonly collection: Collection;
  readonly field: string;
  readonly onDelete: "cascade" | "unlink";
}

const keyOf = ({ owner, id }: Ref) => `${owner}:${id}`;

const followersIn = (model: Model): Follower[] =>
  model.collections.flatMap((collection) =>
    collection.fields.flatMap((field) =>
      field.type === "relation" && !field.global && field.onDelete !== "restrict"
        ? [{ target: keyOf(field.target), collection, field: field.name, onDelete: field.onDelete }]
        : [],
    ),
  );

/** Adds them to `deletes` or `restores`, and to `changes`. No action has both. */
export function withConsequences(model: Model, action: CatalogAction): CatalogAction {
  const effect = action.restores.length > 0 ? "restores" : "deletes";
  if (action[effect].length === 0) {
    return action;
  }
  const followers = followersIn(model);
  const reached = new Set(model.collections.filter(({ name }) => action[effect].includes(name)));
  const changes = new Set(action.changes);
  // A set also gives what is added to it on the way, and each entry once. So a circle ends.
  for (const collection of reached) {
    for (const follower of followers.filter(({ target }) => target === keyOf(collection))) {
      if (follower.onDelete === "cascade") {
        reached.add(follower.collection);
      } else {
        changes.add(`${follower.collection.name}.${follower.field}`);
      }
    }
  }
  return { ...action, changes: [...changes].sort(), [effect]: [...reached].map(({ name }) => name).sort() };
}
