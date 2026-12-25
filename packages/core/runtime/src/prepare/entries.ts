// The entries that the code of the app brings through the registry, checked and prepared. A new kind is added to the list
// here, and no file that loads code changes.
import { type EntryProblem, type LoadedApp, serviceKind } from "@unpublished/contracts";
import { type PreparedEntries, prepareEntries } from "@unpublished/kernel";
import { aroundKind, type RoutedApp, routeKind } from "@unpublished/routes";
import type { Model } from "@unpublished/schema";
import { rolesIn } from "./access.ts";
import type { OwnCode } from "./own-code.ts";

const kinds = [routeKind, aroundKind, serviceKind];
/** All that a file of the app can bring. The catalog and the access rules read theirs by themselves. */
export const kindsOfApp = [
  ...["action", "hook", "job", "role", "restriction", "attribute"].map((kind) => ({ kind })),
  ...kinds,
];

interface EntryOptions {
  readonly model: Model;
  readonly own: OwnCode;
  readonly app: LoadedApp;
  readonly mode: RoutedApp["mode"];
}
export type EntriesResult =
  | { readonly ok: true; readonly entries: PreparedEntries; readonly notes: readonly EntryProblem[] }
  | { readonly ok: false; readonly problems: readonly EntryProblem[] };

const ownerRole = "owner"; // Every app has it, and no file of the app says so.

export function entriesOf({ model, own, app, mode }: EntryOptions): EntriesResult {
  const known: RoutedApp = {
    model,
    roles: [ownerRole, ...rolesIn(own.entries)],
    edges: app.plugins.flatMap(({ name, answers = [] }) => answers.map((address) => ({ plugin: name, address }))),
    mode,
  };
  const entries = own.entries.filter(({ kind }) => kinds.some((one) => one.kind === kind));
  const result = prepareEntries({ kinds, entries, app: known, holdsSecret: app.holdsSecret });
  return result.ok ? { ok: true, entries: result.prepared, notes: result.notes } : result;
}
