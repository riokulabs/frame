// A field that becomes unique in a collection that exists already. Its index is not made yet, so two records could have the
// same value. Whoever builds the last step of a migration takes this file out.
import { safeText } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { Change } from "./compare.ts";
import type { History, MigrationProblem } from "./migration.ts";

type SomeChanges = readonly Pick<Change, "collection" | "field" | "part" | "to">[];

/** Those that are still unique in this model, once each. */
function lateIn(
  changes: SomeChanges,
  model: Model,
): readonly { readonly collection: string; readonly field: string }[] {
  return model.collections.flatMap((collection) =>
    collection.fields
      .filter((field) => "unique" in field && field.unique)
      .filter(({ owner, id }) =>
        changes.some(
          (change) =>
            change.part === "unique" &&
            change.to === true &&
            change.collection?.owner === collection.owner &&
            change.collection.id === collection.id &&
            change.field?.owner === owner &&
            change.field.id === id,
        ),
      )
      .map(({ name }) => ({ collection: collection.name, field: name })),
  );
}

/** `file` is the finished migration in which it stands. */
export function lateUnique(changes: SomeChanges, model: Model, file?: string): readonly MigrationProblem[] {
  return lateIn(changes, model).map(({ collection, field }) => ({
    code: "migration.unsupported_change",
    message:
      `The field ${safeText(field)} of ${safeText(collection)} becomes unique, and the collection exists already. ` +
      "That is not possible yet: two records could have the same value.",
    where: [
      { ...(file !== undefined && { file }), place: `${safeText(collection)}: fields: ${safeText(field)}: unique` },
    ],
    fix: 'Take "unique" out, and plan again. A unique field works in a new collection.',
  }));
}

/** The same for the finished migrations of an app: it can be from before anybody refused this. */
export const lateUniqueIn = ({ finished }: History, model: Model): readonly MigrationProblem[] =>
  finished.flatMap(({ name, migration }) => lateUnique(migration.changes, model, `migrations/${safeText(name)}.json`));
