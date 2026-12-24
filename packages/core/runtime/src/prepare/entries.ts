// The entries that the code of the app brings through the registry, checked and prepared. A new kind is added to the list
// here, and no file that loads code changes.
import type { AppMode, EntryProblem, LoadedApp } from "@unpublished/contracts";
import { type PreparedEntries, prepareEntries } from "@unpublished/kernel";
import { type RoutedApp, routeKind } from "@unpublished/routes";
import type { Model } from "@unpublished/schema";
import { rolesIn } from "./access.ts";
import type { OwnCode } from "./own-code.ts";

export const kinds = [routeKind];

interface EntryOptions {
  readonly model: Model;
  readonly own: OwnCode;
  readonly app: LoadedApp;
  /** Absent if the app is only checked. */
  readonly mode: AppMode | undefined;
}
export type EntriesResult =
  | { readonly ok: true; readonly entries: PreparedEntries; readonly notes: readonly EntryProblem[] }
  | { readonly ok: false; readonly problems: readonly EntryProblem[] };

const ownerRole = "owner"; // Every app has it, and no file of the app says so.

export function entriesOf({ model, own, app, mode }: EntryOptions): EntriesResult {
  const known: RoutedApp = {
    model,
    roles: [ownerRole, ...rolesIn(own.access)],
    edges: app.plugins.flatMap(({ name, answers = [] }) => answers.map((address) => ({ plugin: name, address }))),
    ...(mode !== undefined && { mode }),
  };
  const result = prepareEntries({ kinds, entries: own.entries, app: known, holdsSecret: app.holdsSecret });
  return result.ok ? { ok: true, entries: result.prepared, notes: result.notes } : result;
}
