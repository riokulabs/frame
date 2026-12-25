// Checks what `extend`, `replace` and `remove` say, against the addresses that the plugins have.
import { isPlain } from "@unpublished/actions";
import {
  closestName,
  defineKind,
  type EntryProblem,
  type ExtendDefinition,
  type RegistryEntry,
  type RemoveDefinition,
  type RouteDefinition,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { actionOf } from "../action-of.ts";
import { type RouteAddress, readingMethods, readRouteAddress, requestShapeOf } from "../address.ts";
import { type KnownRoute, problemOfAddress } from "../read-route.ts";
import { type PluginAddresses, type PluginRoute, pluginRoutesIn } from "./plugin-routes.ts";

export type AddressChange = ExtendDefinition | RemoveDefinition | RouteDefinition;
export type ChangeEntry = RegistryEntry<AddressChange>;
/** What has to be known of the app to check them. */
export interface ChangedApp {
  readonly edges: readonly PluginAddresses[];
  /** All of them, in the order of their files. */
  readonly changes: readonly ChangeEntry[];
  /** The actions of the app and its plugins, with those that each one calls. */
  readonly actions: readonly { readonly name: string; readonly calls: readonly string[] }[];
}

const kindFor = (kind: AddressChange["kind"], derive: (entry: ChangeEntry) => readonly RegistryEntry[]) =>
  defineKind<AddressChange, undefined, unknown>({
    kind,
    fromPlugins: false, // No plugin changes what the app or another plugin answers.
    derive,
    manifest: () => ({}),
    check: () => [], // The kind of routes checks all of them together: they can be in each other's way.
    notes: () => [],
    prepare: () => undefined,
  });
/** One that is replaced is a route of the app from then on, with everything that belongs to one. */
export const changeKinds = [
  kindFor("extend", () => []),
  kindFor("replace", (entry) => [{ ...entry, kind: "route" }, ...actionOf(entry as RegistryEntry<RouteDefinition>)]),
  kindFor("remove", () => []),
];

export const isBelowEdge = (address: RouteAddress, above: string): boolean =>
  above === "/" ? address.parts.length === 0 : isBelow(address, above);

/**
 * The routes of plugins that the app can replace or remove. One below an address that a plugin answers by itself is none:
 * a change there is for what already answers. Otherwise it would hit the wrong one, and what the app closed stayed open.
 */
export const replaceableIn = (routes: readonly KnownRoute[], edges: ChangedApp["edges"]): readonly PluginRoute[] =>
  routes.flatMap(({ plugin, name, address }) =>
    plugin === undefined || edges.some((edge) => isBelowEdge(address, edge.address)) ? [] : { plugin, name, address },
  );

export function problemsOfChanges(app: ChangedApp, routes: readonly KnownRoute[]): EntryProblem[] {
  // Those that a plugin brings as routes, and those that it answers by itself.
  const brought = replaceableIn(routes, app.edges);
  const isBrought = new Set(brought.map(({ address }) => requestShapeOf(address)));
  const known = new Map(
    [...pluginRoutesIn(app.edges), ...brought].map((route) => [requestShapeOf(route.address), route]),
  );
  const own = routes.filter(({ replaces, plugin }) => !replaces && plugin === undefined);
  const ofOwn = new Set(own.map(({ address }) => requestShapeOf(address)));
  const placed: { readonly entry: ChangeEntry; readonly address: RouteAddress }[] = [];
  const problems = app.changes.flatMap((entry): EntryProblem[] => {
    const result = readRouteAddress(entry.name, true);
    if (!("address" in result)) {
      // That of `replace` is found with the rest of the route.
      return entry.definition.kind === "replace" ? [] : [problemOfAddress(entry.name, result, entry.file)];
    }
    placed.push({ entry, address: result.address });
    const isThere = known.has(requestShapeOf(result.address));
    return isThere
      ? wrongExtend(entry, result.address, isBrought.has(requestShapeOf(result.address)))
      : [notThere(entry, result.address, { app, known, isOwn: ofOwn.has(requestShapeOf(result.address)) })];
  });
  return [...problems, ...inTheWay(placed)];
}

const problem = (code: string, { file }: ChangeEntry, message: string, fix: string): EntryProblem => ({
  code,
  message,
  fix,
  where: [safeText(file)],
});

function notThere(
  entry: ChangeEntry,
  address: RouteAddress,
  { app, known, isOwn }: { app: ChangedApp; known: ReadonlyMap<string, PluginRoute>; isOwn: boolean },
): EntryProblem {
  const [name, what] = [safeText(entry.name), entry.definition.kind];
  if (isOwn) {
    return problem(
      "route.invalid",
      entry,
      `${name} is a route of the app itself, so ${what} is not for it.`,
      "change the route where it is written.",
    );
  }
  const silent = app.edges.find(({ routes, address: above }) => routes === undefined && isBelow(address, above));
  if (silent !== undefined) {
    const message = `The plugin ${safeText(silent.plugin)} does not say which addresses it has, so ${what} cannot change ${name}.`;
    return problem("route.unknown", entry, message, "take it out, or ask the author of the plugin for it.");
  }
  const close = closestName(
    entry.name,
    [...known.values()].map((route) => route.name),
  );
  const fix =
    close === undefined
      ? 'look at the addresses with the command "routes".'
      : `write ${safeValue(close)} if you mean that.`;
  return problem(
    "route.unknown",
    entry,
    `No plugin of this app answers at ${name}, so there is nothing to ${what}.`,
    fix,
  );
}

const isBelow = ({ parts }: Pick<RouteAddress, "parts">, above: string): boolean =>
  above
    .split("/")
    .filter(Boolean)
    .every((word, index) => {
      const part = parts[index];
      return part !== undefined && "word" in part && part.word === word;
    });

function wrongExtend(entry: ChangeEntry, { method }: RouteAddress, isBrought: boolean): EntryProblem[] {
  const { definition } = entry;
  if (definition.kind !== "extend") {
    return [];
  }
  const name = safeText(entry.name);
  if (isBrought) {
    const message = `extend stands at ${name}, which is a route that a plugin brings. That cannot be done yet.`;
    return [problem("route.invalid", entry, message, "take it out, or write a route of your own with replace.")];
  }
  if (!readingMethods.includes(method)) {
    const message = `extend stands at ${name}, which changes something. That cannot be done yet.`;
    return [problem("route.invalid", entry, message, "take it out, or write a route of your own with replace.")];
  }
  const { written } = definition;
  const isRight =
    isPlain(written) &&
    Object.keys(written).join() === "after" &&
    "after" in written &&
    typeof written.after === "function";
  return isRight
    ? []
    : [
        problem(
          "route.invalid",
          entry,
          `extend at ${name} has a wrong form.`,
          `write extend(${safeValue(entry.name)}, { after: ({ answer }) => ... }).`,
        ),
      ];
}

/** Several can add to one address. Everything else decides alone what stands there. */
const inTheWay = (placed: readonly { readonly entry: ChangeEntry; readonly address: RouteAddress }[]): EntryProblem[] =>
  [...Map.groupBy(placed, ({ address }) => requestShapeOf(address)).values()]
    .filter((same) => same.length > 1 && same.some(({ entry }) => entry.definition.kind !== "extend"))
    .map((same) => ({
      code: "route.taken",
      message: `Several change one address: ${same.map(({ entry }) => `${entry.definition.kind} ${safeText(entry.name)}`).join(", ")}.`,
      where: [...new Set(same.map(({ entry }) => safeText(entry.file)))],
      fix: "keep one of them. Only extend can stand several times at one address, and only beside others of its kind.",
    }));

/** That of the route in the place of the old one. It stands at this address, so it is no other way. */
const actionIn = ({ definition }: ChangeEntry): unknown =>
  definition.kind === "replace" && "action" in definition.written ? definition.written.action : undefined;

/** Whoever closes an address may believe that nobody can run the action any more. */
export function notesOnChanges(app: ChangedApp): EntryProblem[] {
  const routes = pluginRoutesIn(app.edges);
  const shapeOf = (name: string) => {
    const result = readRouteAddress(name, true);
    return "address" in result ? requestShapeOf(result.address) : undefined;
  };
  const closing = app.changes.filter(({ definition }) => definition.kind !== "extend");
  const closed = new Set(closing.map(({ name }) => shapeOf(name)));
  const left = routes.filter(({ address }) => !closed.has(requestShapeOf(address)));
  return closing.flatMap((entry) => {
    const offers = routes.find(({ address }) => requestShapeOf(address) === shapeOf(entry.name))?.offers;
    const ways = [
      ...left.filter((route) => route.offers === offers).map(({ name }) => safeText(name)),
      ...app.actions
        .filter(({ name, calls }) => offers !== undefined && calls.includes(offers) && name !== actionIn(entry))
        .map(({ name }) => `the action ${safeText(name)}`),
    ];
    if (offers === undefined || ways.length === 0) {
      return [];
    }
    const what = entry.definition.kind === "remove" ? "is closed" : "has a route of the app";
    return [
      {
        code: "route.other_ways",
        message: `${safeText(entry.name)} ${what}, and whoever has the right ${safeText(offers)} still gets there by: ${ways.join(", ")}.`,
        where: [safeText(entry.file)],
        fix: `take the right ${safeText(offers)} away from the roles if nobody should.`,
      },
    ];
  });
}
