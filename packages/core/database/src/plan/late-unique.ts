// A field that becomes unique in a collection that exists already. Its index is not made yet, so two records could have the
// same value. Whoever builds the last step of a migration takes this file out.
import { safeText } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { Change } from "./compare.ts";
import { differenceSince } from "./difference.ts";
import { readHistory } from "./history.ts";
import type { History, Migration, MigrationProblem } from "./migration.ts";

type SomeChanges = readonly Pick<Change, "collection" | "field" | "part" | "to">[];

/**
 * Those that are still unique in this model, once each. No field of the type `number`: the framework counts these itself, so
 * no two are the same.
 */
function lateIn(
  changes: SomeChanges,
  model: Model,
): readonly { readonly owner: string; readonly collection: string; readonly field: string }[] {
  return model.collections.flatMap((collection) =>
    collection.fields
      .filter((field) => field.type !== "number" && "unique" in field && field.unique)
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
      .map(({ owner, name }) => ({ owner, collection: collection.name, field: name })),
  );
}

/** `file` is the finished migration in which it stands. */
function lateUnique(
  { changes, packages }: { readonly changes: SomeChanges; readonly packages: Migration["packages"] },
  model: Model,
  file?: string,
): readonly MigrationProblem[] {
  return lateIn(changes, model).map(({ owner, collection, field }) => ({
    code: "migration.unsupported_change",
    message:
      `The field ${safeText(field)} of ${safeText(collection)} becomes unique, and the collection exists already. ` +
      "That is not possible yet: two records could have the same value.",
    where: [
      { ...(file !== undefined && { file }), place: `${safeText(collection)}: fields: ${safeText(field)}: unique` },
    ],
    fix:
      owner === "app"
        ? 'Take "unique" out, and plan again. A unique field works in a new collection.'
        : `The plugin ${safeText(packages[owner] ?? owner)} adds this field. Tell its author, or take the plugin out.`,
  }));
}

/** What a plan for this model would hold. If there can be no plan, `planMigration` says why. */
export async function lateUniqueIn(
  folder: string,
  model: Model,
  packages: Migration["packages"],
): Promise<readonly MigrationProblem[]> {
  const read = await readHistory(folder);
  if (!read.ok) {
    return [];
  }
  const difference = differenceSince(read.history.finished.at(-1)?.migration, model, packages);
  return difference.ok ? lateUnique({ changes: difference.changes, packages }, model) : [];
}

/** For the finished migrations of an app: one can be from before anybody refused this. */
export const lateUniqueSince = ({ finished }: History, model: Model): readonly MigrationProblem[] =>
  finished.flatMap(({ name, migration }) => lateUnique(migration, model, `migrations/${safeText(name)}.json`));
