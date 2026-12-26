// How the code of an app rounds that is no action and no hook, for whoever shows it.
import type { CodeRounds } from "@unpublished/actions";
import { type RegistryEntry, readRounds } from "@unpublished/contracts";
import type { KnownRoute } from "@unpublished/routes";

/**
 * Sorted by kind, owner and name. `routes` are those that run, so one of a plugin that the app replaced is not among them. A
 * route with `writes` is not here either: its action has them.
 */
export function codeRoundsIn(
  routes: readonly Pick<KnownRoute, "name" | "plugin" | "action" | "rounds">[],
  entries: readonly RegistryEntry[],
): readonly CodeRounds[] {
  const ofRoutes = routes
    .filter(({ action }) => action === undefined)
    .map(({ name, plugin = "app", rounds }): CodeRounds => ({ kind: "route", owner: plugin, name, rounds }));
  const ofServices = entries
    .filter(({ kind }) => kind === "service")
    .map(({ owner, name, definition }): CodeRounds => {
      const { rounds } = readRounds((definition as { readonly rounds?: unknown }).rounds);
      return { kind: "service", owner, name, rounds };
    });
  return [...ofRoutes, ...ofServices]
    .filter(({ rounds }) => Object.keys(rounds).length > 0)
    .sort((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1));
}

const orderOf = ({ kind, owner, name }: CodeRounds) => JSON.stringify([kind, owner, name]);
