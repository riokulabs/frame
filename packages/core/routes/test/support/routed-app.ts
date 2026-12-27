// An app that is known only as far as its routes need it.
import assert from "node:assert/strict";
import type { RegistryEntry, RouteDefinition } from "@unpublished/contracts";
import { type RoutedApp, routeKind } from "@unpublished/routes";

const project = {
  owner: "app",
  id: "col_project",
  name: "project",
  plural: "projects",
  scope: "workspace",
  mode: "normal",
  extendable: true,
  indexes: [],
  pointedAtBy: [],
  fields: [],
} as const;
export const app: RoutedApp = {
  routes: [],
  model: { format: 1, hash: `sha256:${"0".repeat(64)}`, core: [], collections: [project] },
  roles: ["core.owner", "accountant"],
  edges: [{ plugin: "rest", address: "/api/v1" }],
  changes: [],
  actions: [],
  mode: "development",
  opened: [],
  isSecretReference: (text) => typeof text === "string" && /^env:[A-Z]+$/u.test(text),
  isAllowed: (action) => action !== "project.forget",
};

/** Each route in a file of its own, unless it says which: `a.ts`, `b.ts` and so on. */
export const entriesFor = (...definitions: readonly RouteDefinition[]): readonly RegistryEntry<RouteDefinition>[] =>
  definitions.map((definition, index) => ({
    kind: "route",
    name: definition.name,
    owner: "app",
    file: `routes/${String.fromCharCode(97 + index)}.ts`,
    definition,
  }));

export function routerFor(...definitions: readonly RouteDefinition[]) {
  const entries = entriesFor(...definitions);
  assert.deepEqual(routeKind.check(entries, app), []);
  return routeKind.prepare(entries, app);
}
export function foundIn(router: ReturnType<typeof routerFor>, method: string, address: string) {
  const found = router.find(method, address.split("/").slice(1).filter(Boolean));
  assert.ok(found !== undefined && "route" in found, `${method} ${address} has no route`);
  return found;
}
