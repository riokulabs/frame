// When a change runs, and what it costs on each database (RFC 18 rule 13, RFC 19 rules 2 and 9).
import { type Collection, type Field, type IndexPart, type Ref, roomFor } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { isSeveralLinks } from "../tables/tables.ts";

export type Cost = "nothing" | "instant" | "every-record" | "removes";

/** Without a part in `runs`, nothing stored changes: it holds from the start of the new release. */
export interface Work {
  readonly runs: readonly ("expand" | "contract")[];
  readonly cost: Readonly<Record<Engine, Cost>>;
}

const both = (cost: Cost) => ({ postgres: cost, mariadb: cost });

export const nothing: Work = { runs: [], cost: both("nothing") };
const expandAtOnce: Work = { runs: ["expand"], cost: both("instant") };
const expandAll: Work = { runs: ["expand"], cost: both("every-record") };

export const newCollection = expandAtOnce;
export const newIndex = expandAll;
/** An entry of `takes` for records that are there: counted and written while expanding, and once more while contracting. */
export const takenAnew: Work = { runs: ["expand", "contract"], cost: both("every-record") };
/** One that is gone. Until contracting, the older release still counts with what it gave out. */
export const givenBack: Work = { runs: ["contract"], cost: both("every-record") };
export const removal: Work = { runs: ["expand", "contract"], cost: both("removes") };

/** A relation brings an index and a foreign key, and both read the whole table. That of several links is new and empty. */
export const newField = (field: Field): Work =>
  field.type === "relation" && !isSeveralLinks(field) ? expandAll : expandAtOnce;

/** A fill value is written while expanding already, so that the old release goes on. */
export function required(isRequired: boolean, isFilled: boolean): Work {
  if (!isRequired) {
    // MariaDB rebuilds the table for it.
    return { runs: ["expand"], cost: { postgres: "instant", mariadb: "every-record" } };
  }
  return { runs: isFilled ? ["expand", "contract"] : ["contract"], cost: both("every-record") };
}

/** `after` is the collection as it will be. */
export function unique(field: Field, isUnique: boolean, after: Collection): Work {
  if (field.type === "number") {
    return nothing; // Its index is unique anyway (RFC 17 rule 13).
  }
  if (isUnique) {
    return { runs: ["contract"], cost: both("every-record") };
  }
  return needsOwnIndex(field, after) ? expandAll : expandAtOnce;
}

/** A larger `max` can need a wider column. A smaller one changes nothing stored. */
export const changedMax = (before: Field, after: Field): Work =>
  before.type === "string" && after.type === "string" && roomFor(after.max) > roomFor(before.max)
    ? expandAtOnce
    : nothing;

const withoutStoredDefault: readonly Field["type"][] = ["string", "text", "money", "period", "zonedDatetime"];

/** RFC 17 rule 9: some columns have no default, and only `data` knows it. */
export const changedDefault = ({ type }: Field): Work => (withoutStoredDefault.includes(type) ? nothing : expandAtOnce);

/** A relation that began with this index gets one of its own instead, and that reads the whole table. */
export function removedIndex([first]: readonly IndexPart[], after: Collection): Work {
  const relation = after.fields.find((field) => first !== undefined && "field" in first && isSame(field, first.field));
  const cost = relation !== undefined && needsOwnIndex(relation, after) ? "every-record" : "instant";
  return { runs: ["contract"], cost: both(cost) };
}

/** Disabling a plugin: its foreign keys go. Enabling it again: its links are checked, and the keys come back. */
export function switched(collection: Collection, isShown: boolean): Work {
  if (!collection.fields.some(({ type }) => type === "relation")) {
    return nothing;
  }
  return isShown ? { runs: ["contract"], cost: both("every-record") } : expandAtOnce;
}

/** The same for a field that the plugin added. Its column and the index of a relation stay (RFC 49 rule 27). */
export function switchedField(field: Field, isShown: boolean): Work {
  if (field.type === "relation") {
    return isShown ? { runs: ["contract"], cost: both("every-record") } : expandAtOnce;
  }
  return Object.hasOwn(field, "default") ? changedDefault(field) : nothing;
}

const isSame = (a: Ref, b: Ref) => a.owner === b.owner && a.id === b.id;

/** RFC 17 rule 14. */
function needsOwnIndex(field: Field, { indexes }: Collection): boolean {
  const isFirst = ([first]: readonly IndexPart[]) =>
    first !== undefined && "field" in first && isSame(first.field, field);
  return field.type === "relation" && "unique" in field && !field.unique && !indexes.some(isFirst);
}
