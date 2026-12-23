// How risky an action is with a certain input (RFC 14 rules 48 to 51).
import type { Actions, CatalogAction, Level } from "@unpublished/contracts";
import { freeze } from "./freeze.ts";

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
    const written = actions.get(name)?.risk;
    const answer = written === "by input" ? ask(functions.get(name), checked.values) : written;
    if (!isLevel(answer)) {
      return { ok: true, level: "forbidden", failed: true };
    }
    const isGlobal = actions.get(name)?.systemWorkspaceOnly === true;
    return { ok: true, level: isGlobal && answer === "low" ? "risky" : answer, failed: false };
  };
}

/** What the function gives, or nothing if it throws. `values` belong to this question alone, so nobody else sees them frozen. */
function ask(risk: RiskFunction | undefined, values: object): unknown {
  try {
    const answer = risk?.(freeze({ input: values }) as never);
    if (answer instanceof Promise) {
      // It is no level. If it fails later, that must not stop the process.
      Promise.prototype.then.call(answer, undefined, () => {});
    }
    return answer;
  } catch {
    return undefined;
  }
}
