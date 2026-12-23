import assert from "node:assert/strict";
import { type Author, makeCatalog } from "@unpublished/actions";
import type { Model } from "@unpublished/schema";
import { model } from "../fixtures/helpdesk-model.ts";

/** How often the code of an action ran, and how often a getter. Both have to stay 0. */
export const counts = { runs: 0, reads: 0 };
export const run = async () => {
  counts.runs += 1;
  return { message: "" };
};
export const trapped = <Holder extends object>(holder: Holder, key: string | number): Holder =>
  Object.defineProperty(holder, key, { enumerable: true, get: () => (counts.reads += 1) });

/** The catalog, when nothing is wrong. */
export function goodCatalog(model: Model, authors: readonly Author[] = []) {
  const outcome = makeCatalog(model, authors);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.actions.catalog;
}

export const least = { name: "ticket.test", summary: "Test", input: {}, output: {}, risk: "low", run };

export const catalogOf = (...definitions: unknown[]) => goodCatalog(model, [{ owner: "app", definitions }]);
export const entryOf = (changes: object) =>
  catalogOf({ ...least, ...changes }).find(({ source, owner }) => source === "code" && owner !== "core") ??
  assert.fail();
export const problemsOf = (...definitions: unknown[]) => {
  const outcome = makeCatalog(model, [{ owner: "app", definitions }]);
  return outcome.ok ? [] : outcome.problems;
};

/** Checks that this change to a good definition gives these problems. The places stand behind "app: ticket.test: ". */
export function assertRefused(changes: object, places: readonly string[]) {
  // The descriptors, so that a getter stays one.
  const definition = Object.defineProperties({ ...least }, Object.getOwnPropertyDescriptors(changes));
  assert.deepEqual(
    problemsOf(definition).map(({ code, actions, where }) => [code, actions, where]),
    places.map((place) => ["action.invalid_definition", ["ticket.test"], [`app: ticket.test: ${place}`]]),
  );
  assert.equal(counts.reads, 0);
}
