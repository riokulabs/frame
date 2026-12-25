// Finds the route for a method and an address.
import { isOfFramework } from "./address.ts";
import { type AddressTree, emptyTree, fittingIn, nodeAt, placeholdersIn } from "./address-tree.ts";
import type { ChangedAddresses } from "./changes/changes.ts";
import type { KnownRoute } from "./read-route.ts";

export interface FoundRoute {
  readonly route: KnownRoute;
  /** The parts of the address that stand for placeholders, by their names. */
  readonly parts: ReadonlyMap<string, string>;
  /** What somebody asked for, each part decoded. */
  readonly path: readonly string[];
}
/** There is something at this address, but not for this method. */
export interface WrongMethod {
  readonly allowed: readonly string[];
}
export interface Router {
  /** In the order of their files. */
  readonly routes: readonly KnownRoute[];
  /** `path` has the parts of the address, each decoded. */
  find(method: string, path: readonly string[]): FoundRoute | WrongMethod | undefined;
  /** Those of plugins that the app has not opened. Nobody finds them. */
  readonly closed: readonly KnownRoute[];
  /** The addresses of plugins that the app has changed. */
  readonly changed: ChangedAddresses;
}

/** With GET, HEAD is allowed too. */
export const allowedWith = (methods: readonly string[]): readonly string[] =>
  methods.flatMap((one) => (one === "GET" ? ["GET", "HEAD"] : [one]));

export function makeRouter(
  routes: readonly KnownRoute[],
  changed: ChangedAddresses,
  closed: readonly KnownRoute[] = [],
): Router {
  const byMethod = new Map<string, AddressTree<KnownRoute>>();
  // One in the place of a plugin's is found where that stood. Here, its placeholder could take other addresses of the plugin.
  for (const route of routes.filter(({ replaces }) => replaces !== true)) {
    const { method, parts } = route.address;
    const root = byMethod.get(method) ?? emptyTree<KnownRoute>();
    byMethod.set(method, root);
    nodeAt(root, parts).value = route;
  }
  const routeAt = (method: string, path: readonly string[]) => {
    const root = byMethod.get(method);
    return root && fittingIn(root, path);
  };
  return {
    routes,
    closed,
    changed,
    find(method, path) {
      if (isOfFramework(path[0])) {
        return undefined; // Otherwise a placeholder in the first part would take what belongs to the framework.
      }
      if (changed.isTaken(method, path)) {
        return changed.find(method, path);
      }
      const route = routeAt(method === "HEAD" ? "GET" : method, path);
      if (route !== undefined) {
        return { route, parts: placeholdersIn(route.address.parts, path), path };
      }
      const allowed = [...byMethod.keys()].filter((other) => routeAt(other, path) !== undefined);
      return allowed.length === 0 ? undefined : { allowed: allowedWith(allowed) };
    },
  };
}
