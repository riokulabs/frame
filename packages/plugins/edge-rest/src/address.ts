// The addresses of actions and collections, below the one of the edge (RFC 37 rules 1 to 6).
import {
  type CatalogAction,
  closestName,
  type Described,
  type DescribedCollection,
  type Description,
} from "@unpublished/sdk";

/** The number is that of the rules, not of the app. */
export const edgeAddress = "/api/v1";

/** A part of an address. `null` stands for the ID of a record, so no text in a request can be taken for it. */
type Part = string | null;
type Method = "GET" | "QUERY" | "POST" | "PATCH" | "DELETE";

export type Leads =
  | { readonly to: "action"; readonly action: CatalogAction; readonly dryRun: boolean }
  /** `list` is a simple question, `query` is any, `one` is one record, and `history` what happened to it. */
  | { readonly to: "list" | "query" | "totals" | "one" | "history"; readonly collection: DescribedCollection }
  | { readonly to: "document"; readonly name: string };

export interface Address {
  readonly method: Method;
  /** For the log and the description, such as "/api/v1/tickets/{id}". It holds nothing from a request. */
  readonly route: string;
  readonly leads: Leads;
}

export type Found =
  | { readonly ok: true; readonly address: Address; readonly id?: string }
  | { readonly ok: false; readonly code: "request.unknown_address" | "data.not_found" }
  | { readonly ok: false; readonly code: "request.wrong_method"; readonly allow: string };

export interface Addresses {
  readonly all: readonly Address[];
  /** The names of the actions, and `<collection>.read`, that have an address. */
  readonly offers: readonly string[];
  /** `path` has the parts behind the address of the edge, each decoded. */
  find(method: string, path: readonly string[]): Found;
}

type Problems = Extract<Description, { readonly ok: false }>["problems"];
type Placed = Address & { readonly parts: readonly Part[] };

const idForm = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** An ID stands behind the plural, which is the first part for the app and the second one for a plugin. */
const placesOfId = [1, 2];
const documents = ["openapi.json", "openapi-3.1.json"];

const placed = (method: Method, parts: readonly Part[], leads: Leads): Placed => ({
  ...{ method, parts, leads },
  route: [edgeAddress, ...parts.map((part) => part ?? "{id}")].join("/"),
});

/** The collection, or the name of a collection of the core, and the verb. */
function splitName(name: string): [collection: string, verb: string] {
  const dot = name.lastIndexOf(".");
  return [name.slice(0, dot), name.slice(dot + 1)];
}

/** The parts of the address of a collection. The name of one that a plugin has begins with the key and a dot. */
export function partsOf({ name, plural }: Pick<DescribedCollection, "name" | "plural">): string[] {
  const dot = name.indexOf(".");
  return dot === -1 ? [plural] : [name.slice(0, dot), plural];
}

function actionAddress(action: CatalogAction, collections: ReadonlyMap<string, DescribedCollection>): Placed[] {
  const [name, verb] = splitName(action.name);
  const collection = collections.get(name);
  const at = (method: Method, parts: readonly Part[]) => [
    placed(method, parts, { to: "action", action, dryRun: false }),
    placed(method, [...parts, ".try"], { to: "action", action, dryRun: true }),
  ];
  if (collection === undefined) {
    // Only the core has actions without a collection that is described, and their names begin with "core.".
    return at("POST", [...name.split("."), verb]);
  }
  const parts = partsOf(collection);
  if (verb === "create") {
    return at("POST", parts);
  }
  if (verb === "update" || verb === "delete") {
    return at(verb === "update" ? "PATCH" : "DELETE", [...parts, null]);
  }
  return at("POST", action.target === undefined ? [...parts, verb] : [...parts, null, verb]);
}

function readAddresses(collection: DescribedCollection): Placed[] {
  const parts = partsOf(collection);
  return [
    placed("GET", parts, { to: "list", collection }),
    placed("QUERY", parts, { to: "query", collection }),
    placed("POST", [...parts, ".query"], { to: "query", collection }),
    placed("QUERY", [...parts, ".totals"], { to: "totals", collection }),
    placed("POST", [...parts, ".totals"], { to: "totals", collection }),
    placed("GET", [...parts, null], { to: "one", collection }),
    // What happened to a member is for those who may see their roles and tokens, and nobody can say yet who that is.
    ...(collection.owner === "core"
      ? []
      : [placed("GET", [...parts, null, ".history"], { to: "history", collection })]),
  ];
}

/** The others are not built yet. A dry run must never become a real one. */
export const isAnswered = ({ leads }: Address): boolean =>
  leads.to === "action" ? !leads.dryRun : ["list", "query", "one", "history"].includes(leads.to);

const keyOf = (parts: readonly Part[]) => JSON.stringify(parts);
const withoutId = (path: readonly string[], place: number) =>
  keyOf(path.map((part, at) => (at === place ? null : part)));

/** `HEAD` goes wherever `GET` does. */
const allowOf = (there: readonly Placed[]) =>
  there.flatMap(({ method }) => (method === "GET" ? ["GET", "HEAD"] : [method])).join(", ");

function finder(all: readonly Placed[]): Addresses["find"] {
  const byParts = Map.groupBy(all, ({ parts }) => keyOf(parts));
  return (method, path) => {
    // A verb comes before an ID: no verb has the form of one.
    const exact = byParts.get(keyOf(path));
    const place = exact === undefined ? placesOfId.find((at) => byParts.has(withoutId(path, at))) : undefined;
    const id = place === undefined ? undefined : path[place];
    const there = exact ?? (place === undefined ? undefined : byParts.get(withoutId(path, place)));
    if (there === undefined) {
      return { ok: false, code: "request.unknown_address" };
    }
    if (id !== undefined && !idForm.test(id)) {
      return { ok: false, code: "data.not_found" };
    }
    const address = there.find((one) => one.method === (method === "HEAD" ? "GET" : method));
    if (address === undefined) {
      return { ok: false, code: "request.wrong_method", allow: allowOf(there) };
    }
    return { ok: true, address, ...(id === undefined ? {} : { id }) };
  };
}

/** What stands in the setting `off` has no address. An entry that names nothing is a problem, and stops the start. */
export function addressesOf({
  actions,
  collections,
  settings,
}: Described):
  | { readonly ok: true; readonly addresses: Addresses }
  | { readonly ok: false; readonly problems: Problems } {
  const byName = new Map(collections.map((collection) => [collection.name, collection]));
  const offered = [
    ...actions.map((action) => ({ name: action.name, at: actionAddress(action, byName) })),
    ...collections.map((collection) => ({ name: `${collection.name}.read`, at: readAddresses(collection) })),
  ];
  const known = new Set(offered.map(({ name }) => name));
  const off = new Set<unknown>(Array.isArray(settings["off"]) ? settings["off"] : []);
  const problems = [...off]
    .filter((name) => typeof name !== "string" || !known.has(name))
    .map((name) => unknownName(name, known));
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const open = offered.filter(({ name }) => !off.has(name));
  const all = [
    ...open.flatMap(({ at }) => at),
    ...documents.map((name) => placed("GET", [name], { to: "document", name })),
  ];
  return { ok: true, addresses: { all, offers: open.map(({ name }) => name), find: finder(all) } };
}

function unknownName(name: unknown, known: Iterable<string>): Problems[number] {
  const closest = typeof name === "string" ? closestName(name, known) : undefined;
  return {
    code: "api.unknown_name",
    message: `The setting "off" of rest names ${JSON.stringify(name)}, and there is no such action or collection.`,
    fix:
      closest === undefined
        ? 'write the name of an action, or of a collection with ".read" behind it, or take it out.'
        : `write "${closest}", or take it out.`,
  };
}
