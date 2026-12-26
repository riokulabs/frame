// How the code of an app rounds that is no action and no hook, for whoever shows it.
import type { CodeRounds } from "@unpublished/actions";
import { type RegistryEntry, readRounds } from "@unpublished/contracts";

/** Sorted by kind, owner and name. A route with `writes` is not here: its action has them. */
export const codeRoundsIn = (entries: readonly RegistryEntry[]): readonly CodeRounds[] =>
  entries
    .flatMap(({ kind, owner, name, definition }): readonly CodeRounds[] => {
      const code = codeOf(kind, definition);
      return code?.rounds === undefined || (kind !== "service" && "writes" in code)
        ? []
        : [{ kind: kind === "service" ? "service" : "route", owner, name, rounds: readRounds(code.rounds).rounds }];
    })
    .sort((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1));

const orderOf = ({ kind, owner, name }: CodeRounds) => JSON.stringify([kind, owner, name]);

/** The object in which `rounds` stands. */
function codeOf(kind: string, definition: unknown): { readonly rounds?: unknown } | undefined {
  if (kind === "service") {
    return definition as { readonly rounds?: unknown };
  }
  return kind === "route" ? (definition as { readonly written: { readonly rounds?: unknown } }).written : undefined;
}
