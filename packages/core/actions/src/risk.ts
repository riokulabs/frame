// How risky an action is with a certain input (RFC 14 rules 48 to 51).
import { type Actions, type CatalogAction, type Level, safeValue } from "@unpublished/contracts";
import { freeze } from "./freeze.ts";
import { UnknownName, withNames } from "./input/input.ts";

/**
 * How each function failed. Not in the answer: whoever gets that may pass it on. No text of the error is in it (rule 50).
 */
const failures = new WeakMap<object, string>();
export const howItFailed = (answer: object): string => failures.get(answer) ?? "gave no level";

export type RiskFunction = (of: never) => unknown;

const levels: readonly unknown[] = ["low", "risky", "forbidden"];
export const isLevel = (value: unknown): value is Level => levels.includes(value);

/**
 * `functions` holds those of the actions whose level depends on the input.
 *
 * Like the check of the input, the answer does not know who asks: whoever calls it for somebody checks the right first
 * (rule 63). The level alone does not say whether a person has to approve: an action with the level `low` may still
 * delete, so look at `deletes` in the catalog as well, and at the risk of each of its `calls`.
 */
export function riskAssessor(
  catalog: readonly CatalogAction[],
  functions: ReadonlyMap<string, RiskFunction>,
  checkInput: Actions["checkInput"],
): Actions["riskOf"] {
  const actions = new Map(catalog.map((action) => [action.name, action]));
  return (name, input) => {
    const checked = checkInput(name, input);
    if (!checked.ok) {
      return checked;
    }
    const action = actions.get(name);
    const written = action?.risk;
    const answer =
      written === "by input" ? ask(functions.get(name), inputFor(action, checked.values)) : { level: written };
    if (!isLevel(answer.level)) {
      const refused = { ok: true, level: "forbidden", failed: true } as const;
      failures.set(refused, answer.failure ?? "gave no level");
      return refused;
    }
    const isGlobal = action?.systemWorkspaceOnly === true;
    return { ok: true, level: isGlobal && answer.level === "low" ? "risky" : answer.level, failed: false };
  };
}

/** `(input) => input.title` forgets the braces, so the object around the input knows its one name as well (rule 49). */
const inputFor = (action: CatalogAction | undefined, values: object) => {
  const input = withNames(values, Object.keys(action?.input ?? {}), `The input of ${action?.name}`);
  return withNames({ input }, ["input"], `What the function for the risk of ${action?.name} gets`);
};

/** What the function gives, and how it failed if that is no level. `given` belongs to this question alone, so nobody else sees it frozen. */
function ask(risk: RiskFunction | undefined, given: object): { readonly level?: unknown; readonly failure?: string } {
  try {
    const answer = risk?.(freeze(given) as never);
    if (answer instanceof Promise) {
      // It is no level. If it fails later, that must not stop the process.
      Promise.prototype.then.call(answer, undefined, () => {});
      return { failure: "gave a promise, and it has to answer at once" };
    }
    return isLevel(answer)
      ? { level: answer }
      : { failure: answer === undefined ? "gave nothing" : 'gave something else than "low", "risky" or "forbidden"' };
  } catch (error) {
    // The name stands in the code. Any other text can hold a value.
    return {
      failure: error instanceof UnknownName ? `read ${safeValue(error.wrong)}, which is not there` : "threw an error",
    };
  }
}
