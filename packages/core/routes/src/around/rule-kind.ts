// Rules around routes as a kind of the registry: what is checked before the app starts, and which rules a route has.
import {
  type AroundDefinition,
  defineKind,
  type EntryProblem,
  type RegistryEntry,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { readRouteAddress, requestShapeOf } from "../address.ts";
import { pluginRoutesIn } from "../changes/changes.ts";
import type { KnownRoute } from "../read-route.ts";
import { openRoutes, type RoutedApp, routeAddresses, unknownRoles } from "../route-kind.ts";
import { type KnownRule, readRouteRule } from "./read-rule.ts";
import { alwaysCovers, canCover, reachOver } from "./rule-address.ts";
import { unfitRules } from "./unfit-rules.ts";

export interface RouteRules {
  /** The rules that can hold for a request of this route, from the outside in. */
  around(route: KnownRoute): readonly KnownRule[];
}

export const aroundKind = defineKind<AroundDefinition, RouteRules, RoutedApp>({
  kind: "around",
  fromPlugins: false, // Who may do what in an app is said by the app alone.
  derive: () => [],
  manifest: () => ({}),
  check(entries, app) {
    const { rules, problems } = readAll(entries);
    const open = openRoutes(app);
    return [
      ...problems,
      ...rules.flatMap((rule) => unknownRoles({ ...rule, what: "rule" }, app.roles)),
      ...rules.flatMap((rule) => closesOpenRoutes(rule, open)),
      ...rules.flatMap((rule) => refusedAtPlugins(rule, edgesFor(rule, app))),
      ...unfitIn(rules, app).problems,
    ];
  },
  notes(entries, app) {
    const { rules } = readAll(entries);
    return [...rules.flatMap((rule) => notRunFor(rule, edgesFor(rule, app))), ...unfitIn(rules, app).notes];
  },
  prepare(entries) {
    const { rules } = readAll(entries);
    return { around: (route) => rules.filter((rule) => canCover(rule.address, route.address)) };
  },
});

/** In their order: the files by their path, and in a file from top to bottom. */
function readAll(entries: readonly RegistryEntry<AroundDefinition>[]) {
  const ordered = entries.toSorted((one, other) =>
    one.file === other.file ? one.definition.order - other.definition.order : one.file < other.file ? -1 : 1,
  );
  const rules: KnownRule[] = [];
  const problems: EntryProblem[] = [];
  for (const entry of ordered) {
    const result = readRouteRule(entry);
    if (result.rule === undefined) {
      problems.push(...result.problems);
    } else {
      rules.push(result.rule);
    }
  }
  return { rules, problems };
}

function unfitIn(rules: readonly KnownRule[], app: RoutedApp) {
  const routes = routeAddresses(app);
  return routes === undefined ? { problems: [], notes: [] } : unfitRules(rules, { routes, edges: app.edges });
}

/** Nobody who calls an open route has a role, so everybody would be refused, such as whoever sends a webhook. */
function closesOpenRoutes({ name, file, address, roles }: KnownRule, open: readonly KnownRoute[]): EntryProblem[] {
  const closed = roles === undefined ? [] : open.filter((route) => alwaysCovers(address, route.address));
  return closed.length === 0
    ? []
    : [
        {
          code: "around.closes_open",
          message: `The rule around ${safeValue(name)} asks for a role, so nobody could call: ${closed.map((route) => safeText(route.name)).join(", ")}. A route with "from" has no caller with a role.`,
          where: [safeText(file)],
          fix: 'give the rule an address without these routes, such as "/internal/*", or write "roles" into each route that needs them.',
        },
      ];
}

type Edges = RoutedApp["edges"];

/** Without those where the rule covers only what the app has replaced: that are routes of the app, and it runs there. */
function edgesFor({ address }: KnownRule, { edges, changes }: RoutedApp): Edges {
  const replaced = changes.filter(({ definition }) => definition.kind !== "extend").map(({ name }) => shapeOf(name));
  return edges.filter((edge) => {
    const covered = pluginRoutesIn([edge]).filter((route) => canCover(address, route.address));
    const isAllOurs = covered.every((route) => replaced.includes(requestShapeOf(route.address)));
    return covered.length === 0 || !isAllOurs;
  });
}
function shapeOf(name: string): string | undefined {
  const result = readRouteAddress(name, true);
  return "address" in result ? requestShapeOf(result.address) : undefined;
}

const pathOf = (address: string) => (address === "/" ? "/..." : `${address}/...`);
const inWords = (edges: Edges) =>
  edges.map(({ plugin, address }) => `${safeText(pathOf(address))} (plugin ${safeText(plugin)})`).join(", ");

/** The addresses of plugins are no routes, so no rule runs there. Somebody who relied on one would not notice. */
function refusedAtPlugins({ name, file, address, roles, limit }: KnownRule, edges: Edges): EntryProblem[] {
  const missed = edges.filter((edge) => {
    const reach = reachOver(address, edge.address);
    return reach === "inside" || (reach === "above" && (roles !== undefined || limit !== undefined));
  });
  return missed.length === 0
    ? []
    : [
        {
          code: "around.not_covered",
          message: `The rule around ${safeValue(name)} would not run for: ${inWords(missed)}.`,
          where: [safeText(file)],
          fix: "name only addresses of routes. Who may use what a plugin answers is said by the grants in access/, and nothing limits yet how often.",
        },
      ];
}

function notRunFor({ name, file, address }: KnownRule, edges: Edges): EntryProblem[] {
  const missed = edges.filter((edge) => reachOver(address, edge.address) !== undefined);
  return missed.length === 0
    ? []
    : [
        {
          code: "around.not_covered",
          message: `The rule around ${safeValue(name)} does not run for: ${inWords(missed)}.`,
          where: [safeText(file)],
          fix: "never rely on it there. Who may use what a plugin answers is said by the grants in access/.",
        },
      ];
}
