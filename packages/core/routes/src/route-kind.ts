// Routes as a kind of the registry: what is checked before the app starts, and the router that the running app uses.
import {
  type AppMode,
  closestName,
  defineKind,
  type EntryProblem,
  type FoundSecret,
  fixForCodeAsOwner,
  fixForOwner,
  ownerRole,
  type RegistryEntry,
  type RouteDefinition,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { actionOf } from "./action-of.ts";
import { type RouteAddress, readRouteAddress, requestShapeOf } from "./address.ts";
import {
  type ChangedApp,
  changedAddresses,
  isBelowEdge,
  notesOnChanges,
  problemsOfChanges,
  replaceableIn,
} from "./changes/changes.ts";
import { isClosed, noteOnClosed, type OpenedByApp, uselessYes } from "./opened.ts";
import { type KnownRoute, type RoutedModel, readRoute } from "./read-route.ts";
import { makeRouter, type Router } from "./router.ts";
import { secretKey, settingNamedBy } from "./signed/signed.ts";

/** What is known of the app when its routes are checked. */
export interface RoutedApp extends ChangedApp {
  readonly model: RoutedModel;
  /** Those of the app and of its plugins, for what depends on them. */
  readonly routes: readonly RegistryEntry<RouteDefinition>[];
  /** Every role that a member can have. */
  readonly roles: readonly string[];
  /** `not known` for an app that is only checked: nobody knows where it will run, so its routes answer nothing. */
  readonly mode: AppMode | "not known";
  /** What the app has opened of the routes of its plugins. */
  readonly opened: readonly OpenedByApp[];
  /** Whether this role, or some role, may do this action. */
  readonly isAllowed: (action: string, role?: string) => boolean;
  readonly isSecretReference: (text: unknown) => boolean;
  /** By their references. What is not here was not looked for, because the app is only checked. */
  readonly secrets?: ReadonlyMap<string, FoundSecret>;
  /** Whether the app serves one company or many. Absent: one. */
  readonly workspaces?: "one" | "many";
}

type Entries = readonly RegistryEntry<RouteDefinition>[];

export const routeKind = defineKind<RouteDefinition, Router, RoutedApp>({
  kind: "route",
  fromPlugins: true, // Its manifest says what stands in `pluginKinds`.
  derive: (entry) => actionOf(entry),
  manifest: () => ({}),
  check(entries, app) {
    const { routes, problems } = readAll(entries, app);
    const { left, closed } = settled(routes, app);
    return [
      ...problems,
      ...routes.flatMap((route) => unknownRoles({ ...route, what: "route" }, app.roles)),
      ...routes.flatMap((route) => unknownRunsAs(route, app.roles)),
      ...routes.flatMap((route) => wrongPlace(route, app)),
      // A closed one is as if it were not there, so it needs neither.
      ...left.flatMap((route) => [
        ...withoutKey(route, app),
        ...withoutRight(route, app),
        ...withoutCompany(route, app),
      ]),
      ...takenTwice(left),
      ...left.flatMap((route) => takenByPlugin(route, app.edges)),
      ...problemsOfChanges(app, routes),
      ...uselessYes(app.opened, { routes, inUse: [...left, ...closed] }),
    ];
  },
  notes(entries, app) {
    const { left: routes, closed } = settled(readAll(entries, app).routes, app);
    const open = routes.filter(({ isOpen, signed }) => isOpen && signed === undefined);
    const forMembers = routes.filter(
      ({ isOpen, roles, action }) => !isOpen && roles === undefined && action === undefined,
    );
    const forNobody = routes.filter(({ action }) => action !== undefined && !app.isAllowed(action));
    return [
      ...notesOnChanges(app),
      ...closed.map((route) => noteOnClosed(route, app.opened)),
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
      ...noteOn(forNobody, {
        code: "route.for_nobody",
        message: "Nobody can call these routes, because no role allows their action:",
        fix: 'allow the action in a role, such as allow("invoice.send").',
      }),
    ];
  },
  prepare(entries, app) {
    const { left, closed, changes } = settled(readAll(entries, app).routes, app);
    const router = makeRouter(left, changedAddresses({ ...app, changes }, left), closed);
    // Otherwise open routes, which production refuses, could answer there because nobody said that it is production.
    return app.mode === "not known" ? { ...router, find: refuseToAnswer } : router;
  },
});

function refuseToAnswer(): never {
  throw new TypeError("This app was only checked, without the mode in which it runs. Its routes cannot answer.");
}

/** Of every route that there is once the app has changed some. Nothing if one of them has a mistake: that is said first. */
export function routeAddresses(app: RoutedApp): readonly RouteAddress[] | undefined {
  const { routes, problems } = readAll(app.routes, app);
  const { left, closed } = settled(routes, app);
  const replaced = app.changes
    .filter(({ definition }) => definition.kind === "replace")
    .flatMap(({ name }) => {
      const result = readRouteAddress(name, true);
      return "address" in result ? [result.address] : [];
    });
  return problems.length > 0 ? undefined : [...[...left, ...closed].map(({ address }) => address), ...replaced];
}

/** Those that anybody can call, and those for signed messages. One with a mistake is not among them: that is said first. */
export function openRoutes(app: RoutedApp): readonly KnownRoute[] {
  return settled(readAll(app.routes, app).routes, app).left.filter(({ isOpen }) => isOpen);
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

/**
 * What is left once the app has replaced or removed routes that plugins bring. One that takes such a place is a route like
 * any other from then on. `closed` are those that wait for a yes of the app. `changes` are those of addresses that a plugin
 * answers by itself.
 */
function settled(routes: readonly KnownRoute[], { changes, opened, edges }: RoutedApp) {
  const changed = new Set(
    changes.filter(({ definition }) => definition.kind !== "extend").map(({ name }) => shapeOf(name)),
  );
  const brought = replaceableIn(routes, edges).map(({ address }) => requestShapeOf(address));
  const gone = new Set(brought.filter((shape) => changed.has(shape)));
  const left = routes.flatMap((route) => {
    if (!gone.has(requestShapeOf(route.address))) {
      return [route];
    }
    const { replaces, ...others } = route;
    return replaces || route.plugin === undefined ? [others] : [];
  });
  const closed = left.filter((route) => isClosed(route, opened));
  return {
    left: left.filter((route) => !closed.includes(route)),
    closed,
    changes: changes.filter(({ name }) => !gone.has(shapeOf(name) ?? "")),
  };
}
function shapeOf(name: string): string | undefined {
  const result = readRouteAddress(name, true);
  return "address" in result ? requestShapeOf(result.address) : undefined;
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
          fixForOwner(role) ??
          (close === undefined
            ? "name a role that the app defines with defineRole."
            : `write ${safeValue(close)} if you mean that.`),
      };
    });
}

/** With `writes`, the check of the action says so. No code runs as an owner: it could hand out roles. */
const unknownRunsAs = ({ name, file, runsAs, action, plugin }: KnownRoute, known: readonly string[]): EntryProblem[] =>
  runsAs === undefined ||
  action !== undefined ||
  (plugin === undefined ? runsAs !== ownerRole && known.includes(runsAs) : runsAs === `${plugin}.system`)
    ? []
    : [
        {
          code: "route.invalid",
          message: `The route ${safeText(name)} runs as ${safeValue(runsAs)}, and that is no role ${plugin === undefined ? "of the app that code" : "that this plugin"} can have.`,
          where: [safeText(file)],
          fix:
            plugin === undefined
              ? (fixForCodeAsOwner(runsAs) ?? "name a role that the app defines with defineRole.")
              : `write runsAs: ${safeValue(`${plugin}.system`)}. It has the grants in the manifest of the plugin.`,
        },
      ];

/** Whoever calls an open one reads with this role, so its rights are open to anybody there. */
const withRole = (route: KnownRoute): KnownRoute =>
  route.runsAs === undefined ? route : { ...route, name: `${route.name} (with the role ${route.runsAs})` };

/** A plugin could read every secret of the app if it named the place of one. So it can only name a setting of its own. */
function wrongPlace({ name, file, plugin, signed }: KnownRoute, { isSecretReference }: RoutedApp): EntryProblem[] {
  const fits = plugin === undefined ? isSecretReference : (text: string) => settingNamedBy(text) !== undefined;
  if (signed === undefined || fits(signed.secret)) {
    return [];
  }
  const [what, fix] =
    plugin === undefined
      ? [
          "the place",
          'write { secret: "env:STRIPE_SECRET" } with the name of your variable, or "file:" with a full path.',
        ]
      : [
          "a setting of its plugin as the place",
          'write { secret: "setting:webhookSecret" } with the name of the setting.',
        ];
  return [
    {
      code: "route.invalid",
      message: `The route ${safeText(name)} does not name ${what} of its secret.`,
      where: [safeText(file)],
      fix,
    },
  ];
}

/** It names the route and the place of the secret, and never its text. */
function withoutKey(route: KnownRoute, app: RoutedApp): EntryProblem[] {
  const { name, file, plugin, signed } = route;
  if (signed === undefined || wrongPlace(route, app).length > 0) {
    return [];
  }
  const found = app.secrets?.get(secretKey(plugin, signed.secret));
  if (found === undefined || (found.ok && signed.scheme.keyFrom(found.secret.reveal()))) {
    return [];
  }
  const why = found.ok ? "it cannot be a key for this signature" : found.reason;
  return [
    {
      code: "route.invalid",
      message: `The secret of the route ${safeText(name)} cannot be used: ${why}.`,
      where: [safeText(file)],
      fix: found.ok ? `copy the whole secret from the sender into ${safeText(signed.secret)}.` : found.fix,
    },
  ];
}

/** Nobody is signed in, so it is the role that has to be allowed to do the action. */
const withoutRight = (
  { name, file, plugin, signed, action, runsAs }: KnownRoute,
  { isAllowed }: RoutedApp,
): EntryProblem[] =>
  signed === undefined || action === undefined || runsAs === undefined || isAllowed(action, runsAs)
    ? []
    : [
        {
          code: "route.invalid",
          message: `The role ${safeValue(runsAs)} may not do ${safeText(action)}, so the route ${safeText(name)} could change nothing.`,
          where: [safeText(file)],
          fix:
            plugin === undefined
              ? `write allow(${safeValue(action)}) in this role.`
              : `add ${safeValue(action)} to the grants of "runsAs" in plugin.manifest.json.`,
        },
      ];

/** The address could name one, and nobody has signed that: the same message would count again for another company. */
const withoutCompany = (
  { name, file, signed, runsAs }: KnownRoute,
  { workspaces }: Pick<RoutedApp, "workspaces">,
): EntryProblem[] =>
  workspaces !== "many" || signed === undefined || signed.workspace !== undefined || runsAs === undefined
    ? []
    : [
        {
          code: "route.invalid",
          message: `This app has many workspaces, and the route ${safeText(name)} does not say for which one a message is.`,
          where: [safeText(file)],
          fix: "write a function for workspace in signed. It gets the message, and gives the ID of the workspace.",
        },
      ];

const namesOf = (routes: readonly KnownRoute[]) =>
  routes
    .map(({ name, plugin }) => `${safeText(name)}${plugin === undefined ? "" : ` of the plugin ${safeText(plugin)}`}`)
    .join(", ");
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
