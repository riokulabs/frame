// What differs between an app and its last finished migration (RFC 18 rules 10, 28 and 29, RFC 49 rule 26).
import type { Collection, FieldRef, Model, Ref } from "@unpublished/schema";
import { type Change, compareModels, type Stored } from "./compare.ts";
import { storedCollections } from "./hidden-fields.ts";
import type { Adopted, Migration, Outcome } from "./migration.ts";

export const nothingStored: Stored = { model: { collections: [] }, hidden: [] };

export interface Difference extends Pick<Migration, "packages" | "hidden" | "hiddenFields"> {
  readonly changes: readonly Change[];
  readonly adopted: readonly Adopted[];
}

/** `packages` has the key and the package of every enabled plugin. Without a migration, nothing is stored yet. */
export function differenceSince(
  last: Migration | undefined,
  model: Model,
  packages: Migration["packages"],
): Outcome<Difference> {
  const compared = compareModels(last ?? nothingStored, model, new Set(Object.keys(packages)));
  if (!compared.ok) {
    return compared;
  }
  const { changes, hiddenFields } = compared;
  const hidden = withPointers(compared.hidden);
  const all = { ...last?.packages, ...packages };
  return {
    ...{ ok: true, changes, hidden },
    ...(hiddenFields === undefined ? {} : { hiddenFields }),
    adopted: adoptedSince(last?.packages ?? {}, packages),
    packages: packagesOf({ model, hidden, ...(hiddenFields === undefined ? {} : { hiddenFields }) }, all),
  };
}

/** As `checkModel` wants them: only what is hidden too can point to something hidden. */
const withPointers = (hidden: readonly Collection[]): Collection[] =>
  hidden.map((target) => ({
    ...target,
    pointedAtBy: hidden.flatMap(({ owner, id, fields }) =>
      fields
        .filter((field) => field.type === "relation" && isSame(field.target, target))
        .map((field): FieldRef => ({ collection: { owner, id }, field: { owner: field.owner, id: field.id } })),
    ),
  }));
const isSame = (a: Ref, b: Ref) => a.owner === b.owner && a.id === b.id;

/** The keys that have another package now, also one without a collection: it could remove those of the old one. */
const adoptedSince = (before: Migration["packages"], now: Migration["packages"]): Adopted[] =>
  Object.entries(before).flatMap(([key, from]) => {
    const to = Object.hasOwn(now, key) ? now[key] : undefined;
    return to === undefined || to === from ? [] : [{ key, from, to }];
  });

/** Whoever has a collection or a field in it. */
export const ownersIn = (collections: readonly Collection[]): Set<string> =>
  new Set(collections.flatMap(({ owner, fields }) => [owner, ...fields.map((field) => field.owner)]));

/** Only of those that have something there (rule 28). A disabled plugin has the package that it had before. */
function packagesOf(stored: Stored, packages: Migration["packages"]): Migration["packages"] {
  const owners = ownersIn(storedCollections(stored));
  return Object.fromEntries(Object.entries(packages).filter(([key]) => owners.has(key)));
}
