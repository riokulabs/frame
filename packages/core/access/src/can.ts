// What code hears when it asks whether somebody has a right. Nothing is decided here: it asks what `data` and the actions ask.
import { type CatalogAction, closestName, safeText, safeValue } from "@unpublished/contracts";
import type { Collection, CoreCollection, Model } from "@unpublished/schema";
import type { Everywhere } from "./everywhere.ts";
import { coreRights, findRight, isSystemField, namesOfRights, type Right } from "./read-rules.ts";
import type { Principal } from "./rule-of.ts";
import type { Wholly } from "./uses.ts";

export interface RightQuestion {
  /** The name of the right, and perhaps that of a field, as the code gave them. */
  readonly asked: readonly unknown[];
  /** They came with a token that may only read. */
  readonly mayOnlyRead?: boolean;
}
/** Throws a `TypeError` for a question that has no answer, such as one with a name that does not exist. */
export type HasRight = (principals: readonly Principal[], question: RightQuestion) => boolean;

export function hasRightIn(
  { model, catalog }: { readonly model: Model; readonly catalog: readonly CatalogAction[] },
  { everywhere, wholly }: { readonly everywhere: Everywhere; readonly wholly: Wholly },
): HasRight {
  const readings = [...model.collections, ...model.core].map(({ name }) => `${name}.read`);
  const names = [...readings, ...coreRights.keys(), ...namesOfRights(catalog)];
  const known = new Map(names.map((name) => [name, findRight(name, { model, catalog })]));
  const read = (asked: RightQuestion["asked"]) => {
    const [name, field] = asked;
    const right = typeof name === "string" ? known.get(name) : undefined;
    if (right === undefined) {
      throw new TypeError(`There is no right ${safeValue(name)}.${closeTo(name, names)}`);
    }
    // Also for `undefined`: without the field, the answer would be about something else.
    return { right, part: asked.length > 1 ? partOf(right, field) : undefined };
  };
  return (principals, { asked, mayOnlyRead = false }) => {
    const { right, part } = read(asked);
    const changes = right.isReading !== true && !coreRights.has(right.name);
    if (changes && right.name.startsWith("core.")) {
      throw new TypeError(
        `can does not answer for ${safeText(right.name)}: whether somebody may do it depends on more than a right. Do it, and show what it refuses.`,
      );
    }
    if (isRoleAlone(principals)) {
      throw new TypeError(
        "This code has the rights of a role and not of a person, so can has nobody to answer for. Ask in code without runsAs, and not in a hook or a job of a plugin.",
      );
    }
    if (mayOnlyRead && changes) {
      return false;
    }
    return part === undefined ? wholly(principals, right.name) : everywhere(principals, part.collection, part.field);
  };
}

const isRoleAlone = (principals: readonly Principal[]): boolean =>
  principals.length > 0 && Array.from(principals).every((one) => one?.kind === "system");

function partOf({ name, collection, isReading }: Right, field: unknown) {
  if (collection === undefined || isReading !== true) {
    throw new TypeError(
      `can takes a field only with a right to read, such as can("invoice.read", "total"), and not with ${safeText(name)}.`,
    );
  }
  if (typeof field !== "string") {
    throw new TypeError(
      `The second value of can is ${safeValue(field)}. Give the name of a field, or leave it out to ask about the right alone.`,
    );
  }
  const { owner, id } = collection;
  if (isSystemField(field)) {
    return { collection: { owner, id }, field: { system: field } };
  }
  const fields = fieldsOf(collection);
  const found = fields.find((one) => one.name === field);
  if (found === undefined) {
    const close = closeTo(
      field,
      fields.map((one) => one.name),
    );
    throw new TypeError(`${safeText(collection.name)} has no field ${safeValue(field)}.${close}`);
  }
  return { collection: { owner, id }, field: { owner: found.owner, id: found.id } };
}

const fieldsOf = (collection: Collection | CoreCollection) => ("fields" in collection ? collection.fields : []);

function closeTo(name: unknown, names: readonly string[]): string {
  const close = typeof name === "string" ? closestName(name, names) : undefined;
  return close === undefined ? "" : ` Did you mean ${safeValue(close)}?`;
}
