// Where the records of a collection stand (RFC 24 rule 42).
import type { Table } from "@unpublished/database";
import { type AnyCollection, type Collection, checkValue, type Model } from "@unpublished/schema";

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

export function tableIn(tables: readonly Table[], { owner, id }: Pick<Collection, "owner" | "id">): Table {
  const table = tables.find(({ collection }) => collection.owner === owner && collection.id === id);
  if (table === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  return table;
}

export const isId = (value: unknown): boolean => checkValue({ type: "id" }, value).ok;
