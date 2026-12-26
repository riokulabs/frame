// The entries that the code of the app brings through the registry, checked and prepared. A new kind is added to the list
// here, and no file that loads code changes.
import type { Access } from "@unpublished/access";
import {
  type AppWithSecrets,
  type EntryProblem,
  type FoundSecret,
  type LoadedApp,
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
import type { OwnCode } from "./own-code.ts";
import { pluginAddresses } from "./plugin-addresses.ts";

const kinds = [routeKind, aroundKind, ...changeKinds, serviceKind, singletonKind];
/** All that a file of the app can bring. The catalog and the access rules read theirs by themselves. */
export const kindsOfApp: readonly { readonly kind: string }[] = [
  ...pluginKinds,
  ...["role", "restriction", "attribute"].map((kind) => ({ kind })),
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
}
export type EntriesResult =
  | { readonly ok: true; readonly entries: PreparedEntries; readonly notes: readonly EntryProblem[] }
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

const ownerRole = "owner"; // Every app has it, and no file of the app says so.

export function entriesOf({ model, own, app, catalog, mode, ruleOf, secrets }: EntryOptions): EntriesResult {
  const roles = rolesIn(own.entries);
  const { edges, problems } = pluginAddresses(app, model, catalog);
  const isChange = ({ kind }: { readonly kind: string }) => changeKinds.some((one) => one.kind === kind);
  // What follows from an entry is found again below.
  const all = [...own.entries.filter((entry) => !entry.isDerived), ...broughtIn(app)];
  const known: RoutedApp & AppWithSecrets = {
    services: all.filter((entry): entry is Service => entry.kind === serviceKind.kind),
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
    isAllowed: (action, only) =>
      ruleOf === undefined ||
      (only === undefined ? roles : [only]).some((role) => !ruleOf([{ kind: "system", roles: [role] }], action).never),
  };
  const entries = all.filter((entry) => kinds.some((one) => one.kind === entry.kind));
  const result = prepareEntries<RoutedApp & AppWithSecrets>({
    kinds,
    entries,
    app: known,
    holdsSecret: app.holdsSecret,
  });
  if (result.ok && problems.length === 0) {
    return { ok: true, entries: result.prepared, notes: result.notes };
  }
  return { ok: false, problems: [...problems, ...(result.ok ? [] : result.problems)] };
}
