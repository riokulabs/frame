// The catalog of an app: its actions with the function of each one from code, its hooks and its jobs.
import {
  type Author,
  allowedFor,
  checkHooks,
  type Follows,
  type HookProblem,
  makeCatalog,
  type RestingHook,
} from "@unpublished/actions";
import {
  type ActionDefinition,
  type ActionProblem,
  type Actions,
  closestName,
  type EntryProblem,
  type LoadedApp,
  type LoadProblem,
  type RegistryEntry,
  type RouteDefinition,
  safeText,
} from "@unpublished/contracts";
import type { JobProblem, KnownJob } from "@unpublished/jobs";
import { copyOf, type ReadApp } from "@unpublished/kernel";
import { routeKind } from "@unpublished/routes";
import type { Model } from "@unpublished/schema";
import { readFollows } from "./check-follows.ts";
import { unknownJobRoles } from "./check-jobs.ts";
import { ofJob, readJobs, withJobs } from "./job-actions.ts";
import type { OwnCode } from "./own-code.ts";
import { withoutEffect } from "./without-effect.ts";

export interface Catalog {
  readonly actions: Actions;
  /** The function of each action from code, by the name of the action. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
  /** The names of those that belong to a route or a job with `writes`. They have no function in `run`. */
  readonly byRoute: ReadonlySet<string>;
  readonly hooks: readonly OwnedHook[];
  /** By their names. */
  readonly jobs: ReadonlyMap<string, AppJob>;
  /** What follows an event, by the name of the event. */
  readonly follows: Follows;
  /** Those that never run, because the plugin that they are about is not enabled. Whoever starts the app names them. */
  readonly resting: readonly RestingHook[];
}
export interface AppJob extends KnownJob {
  /** What `job` gave. The code that calls `later` holds this one, and not the copy from which the job was read. */
  readonly definition: object;
}
export interface OwnedHook {
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly package?: string;
  /** The file of a hook of the app. */
  readonly place?: string;
  /** What the app lets this plugin write. */
  readonly mayWrite?: readonly string[];
  readonly hook: unknown;
}

interface NoCatalog {
  readonly ok: false;
  readonly problems: readonly (ActionProblem | LoadProblem | HookProblem | JobProblem | EntryProblem)[];
  /** The one that there would be with every yes, if nothing else is missing. Only for looking for more problems. */
  readonly withEveryYes?: Actions["catalog"];
}

const closeTo = (name: string, others: readonly string[]) => {
  const closeInMayWrite = closestName(name, others);
  return closeInMayWrite === undefined ? {} : { closeInMayWrite };
};

type CatalogResult = { readonly ok: true; readonly value: Catalog } | NoCatalog;
type Loaded = Pick<LoadedApp, "plugins" | "holdsSecret">;

/** The step `actions`. */
export function catalogOf(model: Model, own: OwnCode, app: ReadApp, loaded: Loaded): CatalogResult {
  const read = readCatalog(model, own, app, loaded);
  if (!read.ok) {
    return read;
  }
  const { catalog } = read.value.actions;
  const following = readFollows(
    model,
    catalog,
    own,
    loaded.plugins.map(({ key, name, entries }) => ({
      ...{ key, package: name, entries, mayHear: allowedFor(app.config.mayHear, name) },
    })),
    loaded.holdsSecret,
  );
  const ofRoles = unknownJobRoles(read.value.jobs, own, loaded);
  const problems = [...ofRoles, ...(following.ok ? [] : following.problems)];
  return following.ok && problems.length === 0
    ? { ok: true, value: { ...read.value, follows: following.follows } }
    : { ok: false, problems, withEveryYes: catalog };
}

type ReadCatalog = { readonly ok: true; readonly value: Omit<Catalog, "follows"> } | NoCatalog;

function readCatalog(model: Model, own: OwnCode, { config, plugins }: ReadApp, loaded: Loaded): ReadCatalog {
  const broughtBy = new Map(loaded.plugins.map(({ name, entries }) => [name, entries]));
  const ofPlugin = (name: string, kind: string) =>
    (broughtBy.get(name) ?? []).filter((entry) => entry.kind === kind).map(({ definition }) => definition);
  /** Those of its routes with `writes`. The manifest states them with their routes. */
  const ofRoutes = new Map(loaded.plugins.map(({ name, entries }) => [name, actionsOfRoutes(entries)]));
  const others = Object.keys(config.mayWrite ?? {}).filter((name) => plugins.every((plugin) => plugin.name !== name));
  const ofPlugins = plugins.map(({ name, key }) => ({
    ...{ owner: key, package: name, mayWrite: allowedFor(config.mayWrite, name) },
    ...closeTo(name, others),
  }));
  const ofJobs = [
    ownOf(own, "job"),
    ...ofPlugins.map((plugin) => ({ ...plugin, definitions: ofPlugin(plugin.package, "job") })),
  ];
  const { jobs, checked: goodJobs } = readJobs(model, ofJobs, loaded.holdsSecret);
  const ofActions = [
    ownOf(own, "action"),
    ...ofPlugins.map((plugin) => ({
      ...plugin,
      definitions: [...ofPlugin(plugin.package, "action"), ...(ofRoutes.get(plugin.package) ?? [])],
    })),
  ];
  const { authors, byJob } = withJobs(ofActions, goodJobs);
  const made = makeCatalog(model, authors, loaded.holdsSecret);
  const useless = withoutEffect(own, loaded.holdsSecret);
  if (!made.ok || !jobs.ok || useless.areNamesMissing) {
    const problems = [
      ...(made.ok ? [] : made.problems.map((one) => ofJob(one, byJob))),
      ...(jobs.ok ? [] : jobs.problems),
      ...useless.problems,
    ];
    const asked =
      jobs.ok && !useless.areNamesMissing
        ? makeCatalog(model, withEveryYes(model, authors), loaded.holdsSecret)
        : undefined;
    return { ok: false, problems, ...(asked?.ok === true ? { withEveryYes: asked.actions.catalog } : {}) };
  }
  const ofApp = ownOf(own, "hook");
  const hooks: OwnedHook[] = [
    ...ofApp.definitions.map((hook, index) => ({ owner: "app", place: ofApp.places[index] ?? "", hook })),
    ...plugins.flatMap(({ name, key }) =>
      ofPlugin(name, "hook").map((hook) => ({
        ...{ owner: key, package: name, mayWrite: allowedFor(config.mayWrite, name), hook },
      })),
    ),
  ];
  const byRoute = new Set([
    ...own.entries.flatMap(({ kind, isDerived, name }) => (kind === "action" && isDerived ? name : [])),
    ...[...ofRoutes.values()].flat().map(({ name }) => name),
    ...byJob,
  ]);
  const problems = callsOfRoutes(made.actions.catalog, own, { byRoute, byJob });
  if (problems.length > 0) {
    return { ok: false, problems: [...problems, ...useless.problems] };
  }
  const checked = checkHooks({
    model,
    actions: made.actions,
    plugins: plugins.map(({ key }) => key),
    hooks,
    holdsSecret: loaded.holdsSecret,
  });
  if (!checked.ok) {
    return { ok: false, problems: [...checked.problems, ...useless.problems] };
  }
  if (useless.problems.length > 0) {
    return { ok: false, problems: useless.problems, withEveryYes: made.actions.catalog };
  }
  // `makeCatalog` has checked the form of each, and that no name stands twice.
  const all = authors.flatMap((author) => author.definitions as readonly ActionDefinition[]);
  const run = new Map(all.filter(({ name }) => !byRoute.has(name)).map(({ name, run }) => [name, run]));
  // Inside the transaction the rights of the caller are read again, so what holds the route has to stand in the action.
  const held = made.actions.catalog.map((action) =>
    action.owner !== "app" && byRoute.has(action.name) ? { ...action, heldTo: `${action.owner}.system` } : action,
  );
  const actions = { ...made.actions, catalog: held };
  const written = new Map(
    [...own.entries, ...plugins.flatMap(({ name }) => broughtBy.get(name) ?? [])]
      .filter(({ kind }) => kind === "job")
      .map(({ name, original, definition }) => [name, (original ?? definition) as object]),
  );
  const known = new Map(
    [...jobs.jobs].map(([name, job]) => [name, { ...job, definition: written.get(name) ?? job }] as const),
  );
  return { ok: true, value: { actions, run, byRoute, hooks, jobs: known, resting: checked.resting } };
}

/** The action of a route runs at its address alone, and that of a job as the job, so a call of it could never work. */
const callsOfRoutes = (
  catalog: Actions["catalog"],
  { entries }: OwnCode,
  { byRoute, byJob }: Readonly<Record<"byRoute" | "byJob", ReadonlySet<string>>>,
): ActionProblem[] =>
  catalog.flatMap(({ name, calls }) =>
    calls
      .filter((called) => byRoute.has(called))
      .map((called) => ({
        ...{ code: "action.forbidden_call", actions: [name] },
        where: [entries.find((entry) => entry.kind === "action" && entry.name === name)?.file ?? safeText(name)],
        message: `${safeText(name)} calls ${safeText(called)}, which runs only ${byJob.has(called) ? "as a job" : "at the address of its route"}.`,
        fix: "move what both need into a service, and use it in both.",
      })),
  );

const actionsOfRoutes = (entries: readonly RegistryEntry[]): readonly ActionDefinition[] =>
  entries
    .filter((entry): entry is RegistryEntry<RouteDefinition> => entry.kind === routeKind.kind)
    .flatMap((entry) => routeKind.derive(entry))
    .map(({ definition }) => definition as ActionDefinition);

const withEveryYes = ({ collections, core }: Model, authors: readonly Author[]): Author[] =>
  authors.map((author) => ({ ...author, mayWrite: [...collections, ...core].map(({ name }) => name) }));

/** What the files of the app bring of this kind. */
function ownOf({ entries }: OwnCode, kind: string) {
  const own = entries.filter((entry) => entry.kind === kind);
  return {
    owner: "app",
    definitions: own.map(({ definition }) => copyOf(definition)),
    places: own.map(({ file }) => file),
    exports: own.map(({ exportedAs }) => exportedAs),
  };
}
