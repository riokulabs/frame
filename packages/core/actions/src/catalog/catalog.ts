// The catalog of actions: what each one accepts, returns and does (RFC 14).
import { type ActionProblem, type Actions, safeText, someText } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { freeze } from "../freeze.ts";
import { inputChecker } from "../input/input.ts";
import { type RiskFunction, riskAssessor } from "../risk.ts";
import { type Callable, checkAllowed } from "./check-allowed.ts";
import { checkEffects } from "./check-effects.ts";
import { checkNames } from "./check-names.ts";
import { withConsequences } from "./consequences.ts";
import { type Author, actionFromCode, type Draft, readDefinition } from "./from-code.ts";
import { actionsFromSchema } from "./from-schema.ts";
import { definitionPlace, type Found, toProblems } from "./place.ts";

export { allowedFor, checkAllowed } from "./check-allowed.ts";
export { checkEffects } from "./check-effects.ts";
export { oneOf } from "./check-names.ts";
export type { Author } from "./from-code.ts";
export { type Found, inside, type Place, toProblems } from "./place.ts";
export { entriesOf, type Form, type Forms, Report, readList, readObject } from "./read-object.ts";

export type HoldsSecret = (text: string) => boolean;

/**
 * The actions that follow from the model, and those of the authors. Or every mistake in the definitions, without the
 * text of a problem in one that `holdsSecret` finds.
 */
export function makeCatalog(
  model: Model,
  authors: readonly Author[],
  holdsSecret: HoldsSecret = () => false,
):
  | { readonly ok: true; readonly actions: Actions }
  | { readonly ok: false; readonly problems: readonly ActionProblem[] } {
  refuseSameOwner(authors);
  const drafts = authors.flatMap((author) => author.definitions.map((_, index) => readDefinition(author, index)));
  checkNames(model, drafts);
  checkEffects(model, drafts, { holdsSecret });
  const fromSchema = actionsFromSchema(model);
  const found = checkAllowed(model, authors, drafts, [...fromSchema, ...drafts.flatMap(callableFrom)]);
  const problems = toProblems([...found, ...drafts.flatMap((draft) => foundIn(draft, holdsSecret))]);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const fromCode = drafts.flatMap((draft) =>
    draft.name === undefined ? [] : [actionFromCode(draft.name, draft, model)],
  );
  const catalog = [...fromSchema, ...fromCode]
    .map((action) => withConsequences(model, action))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const functions = new Map(
    drafts.flatMap(({ name, risk }): [string, RiskFunction][] =>
      name === undefined || typeof risk !== "function" ? [] : [[name, risk]],
    ),
  );
  const checkInput = inputChecker(catalog);
  return { ok: true, actions: freeze({ catalog, checkInput, riskOf: riskAssessor(catalog, functions, checkInput) }) };
}

/**
 * It looks at the values as they are: half a secret in a text that was cut would not be found (RFC 11 rule 44).
 * It runs no getter. If a text has something from one, the secret can only be found in the text itself.
 */
function foundIn({ author, index, report }: Draft, holdsSecret: HoldsSecret): readonly Found[] {
  const [first] = report.found;
  const given = [author.definitions[index], author.exports?.[index]];
  const hasSecret =
    someText(given, holdsSecret, { runs: false }) ||
    report.found.some(({ message, fix }) => holdsSecret(message) || holdsSecret(fix));
  if (first === undefined || !hasSecret) {
    return report.found;
  }
  return [
    {
      ...{ code: first.code, actions: [], places: [definitionPlace(author, index)] },
      message: "The text of the problem is left out, because it contains a secret.",
      fix: "take the secret out of this definition. Then the problem is shown.",
    },
  ];
}

/** Also with a mistake in it, so that whoever calls it gets every problem in one run. */
const callableFrom = ({ name, author, writes, calls }: Draft): Callable[] =>
  name === undefined ? [] : [{ name, owner: author.owner, writes: textsIn(writes), calls: textsIn(calls) }];
const textsIn = (entries: Draft["writes"]) => entries.filter((entry) => entry !== undefined);

/** That is a mistake of the caller and not of an author. */
function refuseSameOwner(authors: readonly Author[]): void {
  const owners = authors.map(({ owner }) => owner);
  const twice = owners.find((owner, index) => owners.indexOf(owner) !== index);
  if (twice !== undefined) {
    throw new TypeError(`The author ${safeText(twice)} stands twice.`);
  }
}
