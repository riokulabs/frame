// Which lists had very long texts last time. Those take a second statement, so they begin in a transaction (RFC 81 rule 16). It
// decides only that, and never an answer.
import type { AnyCollection, Model } from "@unpublished/schema";
import { LastUsed } from "../last-used.ts";

interface About {
  readonly workspaceId: string;
  readonly collection: AnyCollection;
  /** The names of the texts that it asks for. */
  readonly texts: readonly string[];
  readonly limit: number | undefined;
}
const mostKept = 1_000;
const long = {};
const kept = new WeakMap<Model, LastUsed<typeof long>>();
const keyOf = ({ workspaceId, collection, texts, limit }: About) =>
  JSON.stringify([workspaceId, collection.owner, collection.id, limit, ...texts]);

export const wasLong = (model: Model, about: About): boolean => kept.get(model)?.known(keyOf(about)) !== undefined;

export function noteLong(model: Model, about: About, isLong: boolean): void {
  const all = kept.get(model) ?? new LastUsed(mostKept);
  kept.set(model, all);
  if (isLong) {
    all.put(keyOf(about), long);
  } else {
    all.forget(keyOf(about), long);
  }
}
