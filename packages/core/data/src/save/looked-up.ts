// What the input of an action names was looked up already when the action begins. So a link to it is not asked for once more.
import type { NamedRecord } from "./save.ts";

export interface LookedUp {
  /** They are there for their readers, by a statement after the last lock. */
  found(named: readonly NamedRecord[]): void;
  /** Code begins. It can change what was found, so from here on everything is looked up. */
  forget(): void;
  /** `asked`: the request itself named the action that saves the link. */
  has(part: { readonly asked: boolean }, one: NamedRecord): boolean;
}

/** With whoever wants to read it: a role can see what the caller does not. */
const keyOf = ({ collection, id, readers }: NamedRecord) => JSON.stringify([collection, id, readers]);

export function lookedUpIn(): LookedUp {
  const known = new Set<string>();
  return {
    found(named) {
      for (const one of named) {
        known.add(keyOf(one));
      }
    },
    forget: () => known.clear(),
    has: ({ asked }, one) => asked && known.has(keyOf(one)),
  };
}
