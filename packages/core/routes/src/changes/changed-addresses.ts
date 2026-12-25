// Finds, for a request below the address of a plugin, whether the app has changed what stands there.
import type { ExtendDefinition } from "@unpublished/contracts";
import { readRouteAddress } from "../address.ts";
import { type AddressTree, emptyTree, fittingIn, nodeAt, placeholdersIn } from "../address-tree.ts";
import type { KnownRoute } from "../read-route.ts";
import { allowedWith, type FoundRoute, type WrongMethod } from "../router.ts";
import type { ChangedApp } from "./check-changes.ts";
import { type PluginRoute, pluginRoutesIn } from "./plugin-routes.ts";
import type { Extension } from "./run-after.ts";

/** `path` has the parts of the whole address, each decoded. */
export interface ChangedAddresses {
  /** The app answers here in place of the plugin, or has closed this. */
  isTaken(method: string, path: readonly string[]): boolean;
  /** For one that is taken. Nothing if no method is left. */
  find(method: string, path: readonly string[]): FoundRoute | WrongMethod | undefined;
  /** What adds to the answer of the plugin, in the order in which it runs. */
  extensionsAt(method: string, path: readonly string[]): readonly Extension[];
  /** What the plugins still answer, for whoever wants to see it. */
  readonly left: readonly LeftRoute[];
}
export interface LeftRoute extends Pick<PluginRoute, "name" | "plugin"> {
  /** The files that add to its answer. */
  readonly extendedIn: readonly string[];
}

/** What stands at one address, by its methods. A method that was removed is not there. */
interface Place {
  readonly methods: Map<string, "plugin" | KnownRoute>;
  /** Something there was replaced or removed. The plugin would name its old methods to whoever asks with a wrong one. */
  isChanged: boolean;
  readonly extensions: Map<string, Extension[]>;
}

export function changedAddresses({ edges, changes }: ChangedApp, routes: readonly KnownRoute[]): ChangedAddresses {
  const root: AddressTree<Place> = emptyTree();
  const at = (parts: Parameters<typeof nodeAt>[1]): Place => {
    const node = nodeAt(root, parts);
    node.value ??= { methods: new Map(), isChanged: false, extensions: new Map() };
    return node.value;
  };
  const ofPlugins = pluginRoutesIn(edges);
  // All of them: a word of the plugin comes before the placeholder of a change.
  for (const { address } of ofPlugins) {
    at(address.parts).methods.set(address.method, "plugin");
  }
  for (const { definition, name, file } of inOrder(changes)) {
    const result = readRouteAddress(name, true);
    if (!("address" in result)) {
      continue; // The check has said so, and such an app never runs.
    }
    const { method, parts } = result.address;
    const place = at(parts);
    if (definition.kind === "extend") {
      const all = place.extensions.get(method) ?? [];
      place.extensions.set(method, [...all, { name, file, parts, after: afterOf(definition) }]);
      continue;
    }
    place.isChanged = true;
    const own = routes.find((route) => route.replaces && route.name === name);
    if (own === undefined) {
      place.methods.delete(method);
    } else {
      place.methods.set(method, own);
    }
  }
  const left = ofPlugins.flatMap(({ name, plugin, address: { method, parts } }): LeftRoute[] => {
    const { methods, extensions } = at(parts);
    const files = (extensions.get(method) ?? []).map(({ file }) => file);
    return methods.get(method) === "plugin" ? [{ name, plugin, extendedIn: [...new Set(files)] }] : [];
  });
  const nameOf = (method: string) => (method === "HEAD" ? "GET" : method);
  return {
    left,
    isTaken(method, path) {
      const place = fittingIn(root, path);
      return place?.isChanged === true && place.methods.get(nameOf(method)) !== "plugin";
    },
    find(method, path) {
      const { methods } = fittingIn(root, path) ?? { methods: new Map<string, "plugin" | KnownRoute>() };
      const route = methods.get(nameOf(method));
      if (route !== undefined && route !== "plugin") {
        return { route, parts: placeholdersIn(route.address.parts, path), path };
      }
      return methods.size === 0 ? undefined : { allowed: allowedWith([...methods.keys()]) };
    },
    extensionsAt: (method, path) => fittingIn(root, path)?.extensions.get(nameOf(method)) ?? [],
  };
}

const afterOf = ({ written }: ExtendDefinition) => (written as { readonly after: Extension["after"] }).after;

/** The files by their path, and in a file from top to bottom. */
const inOrder = (changes: ChangedApp["changes"]) =>
  changes.toSorted((one, other) => {
    if (one.file !== other.file) {
      return one.file < other.file ? -1 : 1;
    }
    const [first, second] = [one.definition, other.definition];
    return first.kind === "extend" && second.kind === "extend" ? first.order - second.order : 0;
  });
