// The catalog of actions: what each one accepts, returns and does (RFC 14).
import { type ActionProblem, type Actions, safeText } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { inputChecker } from "../input/input.ts";
import { checkAllowed } from "./check-allowed.ts";
import { checkEffects } from "./check-effects.ts";
import { checkNames } from "./check-names.ts";
import { withConsequences } from "./consequences.ts";
import { type Author, actionFromCode, readDefinition } from "./from-code.ts";
import { actionsFromSchema } from "./from-schema.ts";
import { toProblems } from "./place.ts";

export type { Author } from "./from-code.ts";

/** The actions that follow from the model, and those of the authors. Or every mistake in the definitions. */
export function makeCatalog(
  model: Model,
  authors: readonly Author[],
):
  | { readonly ok: true; readonly actions: Pick<Actions, "catalog" | "checkInput"> }
  | { readonly ok: false; readonly problems: readonly ActionProblem[] } {
  refuseSameOwner(authors);
  const drafts = authors.flatMap((author) => author.definitions.map((_, index) => readDefinition(author, index)));
  checkNames(model, drafts);
  checkEffects(model, drafts);
  const found = checkAllowed(model, authors, drafts);
  const problems = toProblems([...found, ...drafts.flatMap(({ report }) => report.found)]);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const fromCode = drafts.flatMap((draft) =>
    draft.name === undefined ? [] : [actionFromCode(draft.name, draft, model)],
  );
  const catalog = [...actionsFromSchema(model), ...fromCode]
    .map((action) => withConsequences(model, action))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return { ok: true, actions: freeze({ catalog, checkInput: inputChecker(catalog) }) };
}

/** That is a mistake of the caller and not of an author. */
function refuseSameOwner(authors: readonly Author[]): void {
  const owners = authors.map(({ owner }) => owner);
  const twice = owners.find((owner, index) => owners.indexOf(owner) !== index);
  if (twice !== undefined) {
    throw new TypeError(`The author ${safeText(twice)} stands twice.`);
  }
}

/** At every depth. */
function freeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    for (const part of Object.values(value)) {
      freeze(part);
    }
    Object.freeze(value);
  }
  return value;
}
