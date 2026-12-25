// Routes as a kind of the registry: what is checked before the app starts, and the router that the running app uses.
import {
  type AppMode,
  closestName,
  defineKind,
  type EntryProblem,
  type RegistryEntry,
  type RouteDefinition,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { actionOf } from "./action-of.ts";
import { requestShapeOf } from "./address.ts";
import { type ChangedApp, changedAddresses, isBelow, notesOnChanges, problemsOfChanges } from "./changes/changes.ts";
import { type KnownRoute, type RoutedModel, readRoute } from "./read-route.ts";
import { makeRouter, type Router } from "./router.ts";

/** What is known of the app when its routes are checked. */
export interface RoutedApp extends ChangedApp {
  readonly model: RoutedModel;
  /** Every role that a member can have. */
  readonly roles: readonly string[];
  /** `not known` for an app that is only checked: nobody knows where it will run, so its routes answer nothing. */
  readonly mode: AppMode | "not known";
  /** Whether some role may do this action. */
  readonly isAllowed: (action: string) => boolean;
}

type Entries = readonly RegistryEntry<RouteDefinition>[];

export const routeKind = defineKind<RouteDefinition, Router, RoutedApp>({
  kind: "route",
  fromPlugins: false, // Until a plugin has a place in its code for them.
  derive: (entry) => actionOf(entry),
  manifest: () => ({}),
  check(entries, app) {
    const { routes, problems } = readAll(entries, app);
    return [
      ...problems,
      ...routes.flatMap((route) => unknownRoles({ ...route, what: "route" }, app.roles)),
      ...routes.flatMap((route) => unknownRunsAs(route, app.roles)),
      ...takenTwice(routes),
      ...routes.flatMap((route) => takenByPlugin(route, app.edges)),
      ...problemsOfChanges(app, routes),
    ];
  },
  notes(entries, app) {
    const { routes } = readAll(entries, app);
    const open = routes.filter(({ isOpen }) => isOpen);
    const forMembers = routes.filter(
      ({ isOpen, roles, action }) => !isOpen && roles === undefined && action === undefined,
    );
    const closed = routes.filter(({ action }) => action !== undefined && !app.isAllowed(action));
    return [
      ...notesOnChanges(app),
      ...noteOn(open.map(withRole), {
        code: "route.open",
        message: "Anybody can call these routes, also without a sign-in:",
        fix: 'take out from: "anyone" where only members should get in.',
      }),
      ...noteOn(forMembers, {
        code: "route.for_all_members",
        message: "Every member can call these routes:",
        fix: "name roles where only some members should get in. Which records they see is limited by their rights in any case.",
      }),
      ...noteOn(closed, {
        code: "route.for_nobody",
        message: "Nobody can call these routes, because no role allows their action:",
        fix: 'allow the action in a role, such as allow("invoice.send").',
      }),
    ];
  },
  prepare(entries, app) {
    const { routes } = readAll(entries, app);
    const router = makeRouter(routes, changedAddresses(app, routes));
    // Otherwise open routes, which production refuses, could answer there because nobody said that it is production.
    return app.mode === "not known" ? { ...router, find: refuseToAnswer } : router;
  },
});

function refuseToAnswer(): never {
  throw new TypeError("This app was only checked, without the mode in which it runs. Its routes cannot answer.");
}

function readAll(entries: Entries, { model }: RoutedApp) {
  const routes: KnownRoute[] = [];
  const problems: EntryProblem[] = [];
  for (const entry of entries) {
    const result = readRoute(entry, model);
    if ("route" in result) {
      routes.push(result.route);
    } else {
      problems.push(...result.problems);
    }
  }
  return { routes, problems };
}

interface NamesRoles extends Pick<KnownRoute, "name" | "file" | "roles"> {
  readonly what: "route" | "rule";
}
export function unknownRoles({ what, name, file, roles = [] }: NamesRoles, known: readonly string[]): EntryProblem[] {
  return roles
    .filter((role) => !known.includes(role))
    .map((role) => {
      const close = closestName(role, known);
      return {
        code: what === "rule" ? "around.invalid" : "route.invalid",
        message: `The ${what} ${safeText(name)} is for the role ${safeValue(role)}, and the app has no such role.`,
        where: [safeText(file)],
        fix:
          close === undefined
            ? "name a role that the app defines with defineRole."
            : `write ${safeValue(close)} if you mean that.`,
      };
    });
}

/** With `writes`, the check of the action says so. No code runs as an owner: it could hand out roles. */
const unknownRunsAs = ({ name, file, runsAs, action }: KnownRoute, known: readonly string[]): EntryProblem[] =>
  runsAs === undefined || action !== undefined || (runsAs !== "owner" && known.includes(runsAs))
    ? []
    : [
        {
          code: "route.invalid",
          message: `The route ${safeText(name)} runs as ${safeValue(runsAs)}, and that is no role of the app that code can have.`,
          where: [safeText(file)],
          fix: "name a role that the app defines with defineRole.",
        },
      ];

/** Whoever calls an open one reads with this role, so its rights are open to anybody there. */
const withRole = (route: KnownRoute): KnownRoute =>
  route.runsAs === undefined ? route : { ...route, name: `${route.name} (with the role ${route.runsAs})` };

const namesOf = (routes: readonly KnownRoute[]) => routes.map(({ name }) => safeText(name)).join(", ");
const filesOf = (routes: readonly KnownRoute[]) => [...new Set(routes.map(({ file }) => safeText(file)))];

const takenTwice = (routes: readonly KnownRoute[]): EntryProblem[] =>
  // Two that replace one address are found with the other changes.
  [
    ...Map.groupBy(
      routes.filter(({ replaces }) => !replaces),
      ({ address }) => requestShapeOf(address),
    ).values(),
  ]
    .filter((same) => same.length > 1)
    .map((same) => ({
      code: "route.taken",
      message: `These routes fit the same requests: ${namesOf(same)}.`,
      where: filesOf(same),
      fix: "keep one of them, or change an address. Names behind a colon make no difference.",
    }));

/** Nothing is below `/`. */
const isBelowEdge = (address: KnownRoute["address"], above: string) =>
  above === "/" ? address.parts.length === 0 : isBelow(address, above);

/** What stands below the address of a plugin always goes to the plugin. */
function takenByPlugin({ name, file, address, replaces }: KnownRoute, edges: RoutedApp["edges"]): EntryProblem[] {
  if (replaces) {
    return [];
  }
  return edges
    .filter((edge) => isBelowEdge(address, edge.address))
    .map(({ plugin, address: above }) => ({
      code: "route.taken",
      message: `The plugin ${safeText(plugin)} answers at ${safeText(above)}, so nobody reaches the route ${safeText(name)}.`,
      where: [safeText(file)],
      fix: "choose an address that does not begin with this one.",
    }));
}

const noteOn = (routes: readonly KnownRoute[], { message, ...note }: Omit<EntryProblem, "where">): EntryProblem[] =>
  routes.length === 0 ? [] : [{ ...note, message: `${message} ${namesOf(routes)}.`, where: filesOf(routes) }];
