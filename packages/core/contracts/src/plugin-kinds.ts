// What a plugin may bring to an app, and what its manifest has to say of each, so that a review sees it.

import type { HookDefinition } from "./actions/actions.ts";
import type { ActionDefinition } from "./define-action.ts";
import type { JobDefinition, OnDefinition } from "./jobs/jobs.ts";
import { defineKind, type EntryKind, type RegistryEntry } from "./registry.ts";
import type { RouteDefinition } from "./routes/routes.ts";
import type { ServiceDefinition, SingletonDefinition } from "./services/services.ts";

/** The catalog of the app checks them, because each has to know all the others. */
const checkedByCatalog = {
  fromPlugins: true,
  derive: () => [],
  check: () => [],
  notes: () => [],
  prepare: (entries: readonly RegistryEntry[]) => entries,
} as const;

/** `contributes` takes these. The manifest has a list for each kind, such as "actions". */
export type Contribution =
  | ActionDefinition
  | HookDefinition
  | JobDefinition
  | OnDefinition
  | RouteDefinition
  | ServiceDefinition
  | SingletonDefinition;

/** The packages that run routes and services check them. Here is only what the manifest states of each. */
export type PluginKind = Pick<EntryKind<unknown, unknown, never>, "kind" | "namedBy" | "manifest">;

/** All that a plugin may bring. A service and a singleton give no right, so their names are enough. */
export const pluginKinds: readonly PluginKind[] = [
  defineKind({ ...checkedByCatalog, kind: "action", manifest: () => ({}) }),
  defineKind({ ...checkedByCatalog, kind: "hook", namedBy: "id", manifest: ({ definition }) => ofHook(definition) }),
  defineKind({ ...checkedByCatalog, kind: "job", manifest: () => ({}) }),
  // The manifest names all events in one list, `follows`, and not each of these.
  { kind: "on", manifest: () => ({}) },
  { kind: "route", manifest: ({ definition }) => ofRoute(definition) },
  { kind: "service", manifest: () => ({}) },
  { kind: "singleton", manifest: () => ({}) },
];

/** Of the code and of the manifest alike. Without running a getter: what a getter would give is not known, and that is never what a manifest says. */
function stored(definition: unknown, name: string): unknown {
  const property = Object.getOwnPropertyDescriptor(Object(definition), name);
  return property?.get === undefined ? property?.value : "a getter";
}

/** The order of the names says nothing. */
function textsIn(definition: unknown, name: string): string | undefined {
  const list = stored(definition, name);
  const texts = Array.isArray(list) ? list.filter((text) => typeof text === "string") : [];
  return texts.length === 0 ? undefined : [...new Set(texts)].sort().join(", ");
}

const effectsOf = (definition: unknown) => ({
  writes: textsIn(definition, "writes"),
  calls: textsIn(definition, "calls"),
  emits: textsIn(definition, "emits"),
});

function ofHook(definition: unknown): Readonly<Record<string, unknown>> {
  return { on: stored(definition, "on"), at: stored(definition, "at"), ...effectsOf(definition) };
}

/** Whoever reads the manifest sees who may call it and what it may do. The code has that in `written`. */
function ofRoute(definition: unknown): Readonly<Record<string, unknown>> {
  const route = stored(definition, "written") ?? definition;
  if (route === "a getter") {
    return { from: route }; // No manifest says that, so the difference is found.
  }
  const from = stored(route, "from");
  return {
    from: typeof from === "object" && from !== null ? "signed" : from, // The start checks what `signed` gave.
    who: stored(route, "who"),
    runsAs: stored(route, "runsAs"),
    action: stored(route, "action"),
    ...effectsOf(route),
    // Also an empty list makes it a route with an action, which asks for a right.
    writes: textsIn(route, "writes") ?? (Array.isArray(stored(route, "writes")) ? "an empty list" : undefined),
  };
}
