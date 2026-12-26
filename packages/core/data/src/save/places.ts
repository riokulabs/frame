// Where the records of a collection stand (RFC 24 rule 42).
import type { Migration, Table } from "@unpublished/database";
import { type AnyCollection, type Collection, checkValue, type Model } from "@unpublished/schema";

/** What the migrations of this release say of what was stored before. */
export interface StoredPast {
  /** In their order. */
  readonly finished: readonly {
    readonly migration: Pick<Migration, "model" | "hidden" | "hiddenFields" | "changes">;
  }[];
  /** Also with the columns of the fields that a disabled plugin left. */
  readonly tables: readonly Table[];
}

/** One that a relation or an input can name: those of the app, and `core.member`. */
export function readableIn(model: Model, name: string): AnyCollection {
  return model.core.find((one) => one.name === name) ?? collectionIn(model, name);
}

/** The tables of the framework are no collections, so nobody can name one of them here. */
export function collectionIn({ collections, core }: Model, name: string): Collection {
  const found = collections.find((one) => one.name === name);
  if (found !== undefined) {
    return found;
  }
  if (core.some((one) => one.name === name)) {
    throw new TypeError(`Only the actions of the core change ${name}, and reading it comes later.`);
  }
  const names = collections.map((one) => one.name).join(", ");
  throw new TypeError(`There is no such collection. These are the collections: ${names}.`);
}

/**
 * For a part of an action. A member is open only to `core.member.update`, and only when the request itself named it: no
 * hook, no `calls` and no code gets here (RFC 50 rule 13).
 */
export function changeableIn(model: Model, name: string, part: { readonly name: string; readonly asked: boolean }) {
  const isOwn = part.asked && part.name === `${name}.update`;
  return (isOwn ? model.core.find((one) => one.name === name) : undefined) ?? collectionIn(model, name);
}

export function tableIn(tables: readonly Table[], { owner, id }: Pick<Collection, "owner" | "id">): Table {
  const table = tables.find(({ collection }) => collection.owner === owner && collection.id === id);
  if (table === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  return table;
}

export const isId = (value: unknown): boolean => checkValue({ type: "id" }, value).ok;
