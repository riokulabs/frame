// The catalog of an app, with the function of each action from code (RFC 20 rules 23, 25 and 26).
import { makeCatalog } from "@unpublished/actions";
import type { ActionDefinition, ActionProblem, Actions } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { OwnCode } from "./own-code.ts";

export interface Catalog {
  readonly actions: Actions;
  /** The function of each action from code, by the name of the action. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
}

/** The step `actions`. */
export function catalogOf(
  model: Model,
  { definitions, places }: OwnCode,
): { ok: true; value: Catalog } | { ok: false; problems: readonly ActionProblem[] } {
  const made = makeCatalog(model, [{ owner: "app", definitions, places }]);
  if (!made.ok) {
    return made;
  }
  // `makeCatalog` has checked the form of each, and that no name stands twice.
  const run = new Map(
    (definitions as readonly ActionDefinition[]).map((definition) => [definition.name, definition.run]),
  );
  return { ok: true, value: { actions: made.actions, run } };
}
