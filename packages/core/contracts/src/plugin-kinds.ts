// What a plugin may bring to an app, and what its manifest has to say of each, so that a review sees it.

import type { HookDefinition } from "./actions/actions.ts";
import type { ActionDefinition } from "./define-action.ts";
import type { JobDefinition } from "./jobs/jobs.ts";
import { defineKind, type RegistryEntry } from "./registry.ts";

/** The catalog of the app checks them, because each has to know all the others. */
const checkedByCatalog = {
  fromPlugins: true,
  derive: () => [],
  check: () => [],
  notes: () => [],
  prepare: (entries: readonly RegistryEntry[]) => entries,
} as const;

/** `contributes` takes these. The manifest has a list for each kind, such as "actions". */
export type Contribution = ActionDefinition | HookDefinition | JobDefinition;

export const pluginKinds = [
  defineKind({ ...checkedByCatalog, kind: "action", manifest: () => ({}) }),
  defineKind({ ...checkedByCatalog, kind: "hook", namedBy: "id", manifest: ({ definition }) => ofHook(definition) }),
  defineKind({ ...checkedByCatalog, kind: "job", manifest: () => ({}) }),
];

/** Of the code and of the manifest alike. The order of the names in a list says nothing. */
function ofHook(hook: unknown): Readonly<Record<string, unknown>> {
  const stored = (name: string): unknown => Object.getOwnPropertyDescriptor(Object(hook), name)?.value;
  const textsIn = (name: string) => {
    const list = stored(name);
    const texts = Array.isArray(list) ? list.filter((text) => typeof text === "string") : [];
    return texts.length === 0 ? undefined : [...new Set(texts)].sort().join(", ");
  };
  return {
    ...{ on: stored("on"), at: stored("at") },
    ...{ writes: textsIn("writes"), calls: textsIn("calls"), emits: textsIn("emits") },
  };
}
