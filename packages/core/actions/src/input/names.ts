// The input as code gets it: a name that it does not have throws (RFC 23 rule 54). Without that, a misspelled
// `input.emial` would be undefined, and a refusal that depends on it would never come.
import { safeValue } from "@unpublished/contracts";
import { markPlain } from "../plain-object.ts";

/** Code read a name that is not there. */
export class UnknownName extends TypeError {
  readonly wrong: string;

  constructor(what: string, wrong: string, names: readonly string[]) {
    const known =
      names.length === 0 ? "It has no fields." : `These are its fields: ${names.map(safeValue).join(", ")}.`;
    super(`${what} has no ${safeValue(wrong)}. ${known}`);
    this.wrong = wrong;
  }
}

/**
 * A copy of `values` that knows these names. `what` says in the error whose they are.
 *
 * A `Proxy` around the values would be shorter, but `structuredClone` refuses one. As the prototype, it hears only of
 * names that the object itself does not have.
 */
export function withNames<Values extends object>(values: Values, names: readonly string[], what: string): Values {
  const known = new Set(names);
  // Frozen, because code can reach it. What every object has, such as `toString`, comes from behind it.
  const prototype = new Proxy(Object.freeze({}), {
    get(target, name, receiver) {
      // JavaScript itself asks for these two, of anything that is returned or written as JSON.
      const isAsked = name === "then" || name === "toJSON";
      if (typeof name === "string" && !known.has(name) && !(name in target) && !isAsked) {
        throw new UnknownName(what, name, names);
      }
      return Reflect.get(target, name, receiver);
    },
  });
  markPlain(prototype);
  return Object.create(prototype, Object.getOwnPropertyDescriptors(values));
}
