// Finds the route for a method and an address.
import { isOfFramework, type RouteAddress } from "./address.ts";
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
}

interface AddressNode {
  readonly words: Map<string, AddressNode>;
  placeholder?: AddressNode;
  route?: KnownRoute;
}
const emptyNode = (): AddressNode => ({ words: new Map() });

export function makeRouter(routes: readonly KnownRoute[]): Router {
  const byMethod = new Map<string, AddressNode>();
  for (const route of routes) {
    const { method, parts } = route.address;
    const root = byMethod.get(method) ?? emptyNode();
    byMethod.set(method, root);
    nodeFor(root, parts).route = route;
  }
  const routeAt = (method: string, path: readonly string[]) => {
    const root = byMethod.get(method);
    return root && fittingRoute(root, path, 0);
  };
  return {
    routes,
    find(method, path) {
      if (isOfFramework(path[0])) {
        return undefined; // Otherwise a placeholder in the first part would take what belongs to the framework.
      }
      const route = routeAt(method === "HEAD" ? "GET" : method, path);
      if (route !== undefined) {
        return { route, parts: partsFor(route, path), path };
      }
      const allowed = [...byMethod.keys()].filter((other) => routeAt(other, path) !== undefined);
      return allowed.length === 0
        ? undefined
        : { allowed: allowed.flatMap((one) => (one === "GET" ? ["GET", "HEAD"] : [one])) };
    },
  };
}

function nodeFor(root: AddressNode, parts: RouteAddress["parts"]): AddressNode {
  let node = root;
  for (const part of parts) {
    if ("word" in part) {
      const next = node.words.get(part.word) ?? emptyNode();
      node.words.set(part.word, next);
      node = next;
    } else {
      node.placeholder ??= emptyNode();
      node = node.placeholder;
    }
  }
  return node;
}

/** From left to right, a word comes before a placeholder. If nothing fits behind the word, the placeholder is tried. */
function fittingRoute(node: AddressNode, path: readonly string[], index: number): KnownRoute | undefined {
  const part = path[index];
  if (part === undefined) {
    return node.route;
  }
  const word = node.words.get(part);
  const found = word && fittingRoute(word, path, index + 1);
  return found ?? (node.placeholder && fittingRoute(node.placeholder, path, index + 1));
}

const partsFor = ({ address }: KnownRoute, path: readonly string[]): ReadonlyMap<string, string> =>
  new Map(
    address.parts.flatMap((part, index) => {
      const text = path[index];
      return "placeholder" in part && text !== undefined ? [[part.placeholder, text] as const] : [];
    }),
  );
