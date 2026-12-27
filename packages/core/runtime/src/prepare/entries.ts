// The entries that the code of the app brings through the registry, checked and prepared. A new kind is added to the list
// here, and no file that loads code changes.
import type { Access } from "@unpublished/access";
import {
  type AppWithSecrets,
  type EntryProblem,
  type FoundSecret,
  type LoadedApp,
  ownerRole,
  pluginKinds,
  type RegistryEntry,
  type RouteDefinition,
  type ServiceDefinition,
  type SingletonDefinition,
  serviceKind,
  singletonKind,
} from "@unpublished/contracts";
import { isSecretReference, type PreparedEntries, prepareEntries } from "@unpublished/kernel";
import { aroundKind, changeKinds, type RoutedApp, routeKind } from "@unpublished/routes";
import type { Model } from "@unpublished/schema";
import { rolesIn } from "./access.ts";
import type { Catalog } from "./catalog.ts";
import { jobsWithoutRight } from "./check-jobs.ts";
import { notesOnOpenChanges } from "./open-changes.ts";
import type { OwnCode } from "./own-code.ts";
import { pluginAddresses } from "./plugin-addresses.ts";
import { notesOnUnused } from "./unused-actions.ts";

const kinds = [routeKind, aroundKind, ...changeKinds, serviceKind, singletonKind];
/** All that a file of the app can bring. The catalog and the access rules read theirs by themselves. */
export const kindsOfApp: readonly { readonly kind: string }[] = [
  ...pluginKinds,
  ...["on", "role", "restriction", "attribute"].map((kind) => ({ kind })),
  ...kinds,
];

interface EntryOptions {
  readonly model: Model;
  readonly own: OwnCode;
  readonly app: LoadedApp;
  /** Absent if the actions have a mistake. Then nobody looks at the addresses of plugins. */
  readonly catalog: Catalog | undefined;
  readonly mode: RoutedApp["mode"];
  /** Absent if the access rules have a mistake. */
  readonly ruleOf: Access["ruleOf"] | undefined;
  /** Those of the singletons, by their references. */
  readonly secrets: ReadonlyMap<string, FoundSecret>;
  readonly schemaFiles: ReadonlyMap<string, string>;
}
export type EntriesResult =
  | {
      readonly ok: true;
      readonly entries: PreparedEntries;
      readonly notes: readonly EntryProblem[];
      readonly unused: readonly EntryProblem[];
    }
  | { readonly ok: false; readonly problems: readonly EntryProblem[] };

export const routesIn = (entries: readonly RegistryEntry[]): readonly RegistryEntry<RouteDefinition>[] =>
  entries.filter((entry): entry is RegistryEntry<RouteDefinition> => entry.kind === routeKind.kind);
export const singletonsIn = (entries: readonly RegistryEntry[]): readonly RegistryEntry<SingletonDefinition>[] =>
  entries.filter((entry): entry is RegistryEntry<SingletonDefinition> => entry.kind === singletonKind.kind);

/** With what follows from an entry, such as the action of a route with `writes`. */
export function withDerived(entries: OwnCode["entries"]): OwnCode["entries"] {
  return entries.flatMap((entry) => {
    const kind = kinds.find((one) => one.kind === entry.kind);
    const derived = kind?.derive(entry as never) ?? [];
    return [entry, ...derived.map((one) => ({ ...one, exportedAs: entry.exportedAs, isDerived: true as const }))];
  });
}

type Service = RegistryEntry<ServiceDefinition>;

/** What the plugins bring. A problem names the plugin and the place in its list. */
const broughtIn = ({ plugins }: LoadedApp): readonly RegistryEntry[] =>
  plugins.flatMap(({ name, entries }) => entries.map((entry) => ({ ...entry, file: `${name}: ${entry.file}` })));

export function entriesOf(options: EntryOptions): EntriesResult {
  const { model, own, app, catalog, mode, ruleOf, secrets, schemaFiles } = options;
  const roles = rolesIn(own.entries);
  const { edges, problems } = pluginAddresses(app, model, catalog);
  const isAllowedFor = (all: readonly string[], action: string) =>
    ruleOf === undefined || all.some((role) => !ruleOf([{ kind: "system", roles: [role] }], action).never);
  const isChange = ({ kind }: { readonly kind: string }) => changeKinds.some((one) => one.kind === kind);
  // What follows from an entry is found again below.
  const all = [...own.entries.filter((entry) => !entry.isDerived), ...broughtIn(app)];
  const known: RoutedApp & AppWithSecrets = {
    services: all.filter((entry): entry is Service => entry.kind === serviceKind.kind),
    routes: routesIn(all),
    isSecretReference,
    secrets,
    workspaces: app.core.get<"one" | "many">("workspaces"),
    model,
    roles: [ownerRole, ...roles],
    edges,
    changes: catalog === undefined || problems.length > 0 ? [] : (own.entries.filter(isChange) as RoutedApp["changes"]),
    actions: catalog?.actions.catalog ?? [],
    opened: app.plugins.flatMap(({ key, name }) => {
      const routes = Object.entries(app.config.mayOpen ?? {}).find(([one]) => one === name)?.[1];
      return [{ plugin: key, package: name, routes: routes ?? {} }];
    }),
    mode,
    isAllowed: (action, only) => isAllowedFor(only === undefined ? roles : [only], action),
  };
  const { isAllowed } = known;
  const ofJobs = jobsWithoutRight(catalog?.jobs ?? new Map(), own, { loaded: app, isAllowed });
  const entries = all.filter((entry) => kinds.some((one) => one.kind === entry.kind));
  const result = prepareEntries<RoutedApp & AppWithSecrets>({
    kinds,
    entries,
    app: known,
    holdsSecret: app.holdsSecret,
  });
  const others = [...problems, ...ofJobs.problems];
  if (result.ok && others.length === 0) {
    const everyRole = [...roles, ...app.plugins.map(({ key }) => `${key}.system`)];
    const isAllowedAnywhere = (action: string) => isAllowedFor(everyRole, action);
    const unused =
      catalog === undefined
        ? []
        : notesOnUnused({
            catalog,
            own: own.entries,
            schemaFiles,
            isAllowed: isAllowedAnywhere,
            holdsSecret: app.holdsSecret,
          });
    const ofOpen =
      catalog === undefined
        ? []
        : notesOnOpenChanges({
            catalog,
            collections: new Map(model.collections.map(({ name, fields }) => [name, fields.map((one) => one.name)])),
            routes: result.prepared.of(routeKind).routes,
          });
    return { ok: true, entries: result.prepared, notes: [...result.notes, ...ofJobs.notes, ...ofOpen], unused };
  }
  return { ok: false, problems: [...others, ...(result.ok ? [] : result.problems)] };
}
