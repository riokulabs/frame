// Runs a route with rules around it, for one request.
import assert from "node:assert/strict";
import { type AroundDefinition, noServices, type RouteDefinition } from "@unpublished/contracts";
import {
  aroundKind,
  type KnownRule,
  makeRequestCounts,
  type RouteCaller,
  type RuledRun,
  runWithRules,
} from "@unpublished/routes";
import { app, entriesFor, foundIn, routerFor } from "./routed-app.ts";

const none = async () => assert.fail();
export const accountant: RouteCaller = {
  mayOnlyRead: false,
  roles: async () => ["accountant"],
  visitor: async () => ({ id: "1", name: "Ada" }),
  data: (() => ({
    get: none,
    find: none,
    page: none,
    findOne: none,
    exists: none,
    count: none,
    sum: none,
  })) as unknown as RouteCaller["data"],
  heldTo: () => assert.fail(),
  changes: { refusalFor: none, run: none, savedFor: none, isRepeatable: false, check: none },
};
interface Asked extends Partial<Pick<RuledRun, "counts" | "who" | "workspace" | "now" | "hasRight" | "services">> {
  /** With the method in front. */
  readonly address?: string;
  readonly caller?: RouteCaller;
  readonly life?: { isOver: boolean };
}
const statuses: Readonly<Record<string, number>> = { "access.denied": 403 };

/** The rules stand in one file, in this order. */
export async function ask(
  rules: readonly AroundDefinition[],
  definition: RouteDefinition,
  { address = definition.name, caller = accountant, life = { isOver: false }, ...others }: Asked = {},
) {
  const entries = rules.map((rule) => ({
    kind: "around",
    name: rule.name,
    owner: "app",
    file: "routes/around.ts",
    definition: rule,
  }));
  assert.deepEqual(aroundKind.check(entries, { ...app, routes: entriesFor(definition), edges: [] }), []);
  const [method = "", path = ""] = address.split(" ");
  const found = foundIn(routerFor(definition), method, path);
  const errors: unknown[] = [];
  const ignored: KnownRule[] = [];
  const run: RuledRun = {
    request: {
      query: [],
      beginOutside: () => {},
      header: () => undefined,
      bytes: none,
      hasBody: async () => false,
      json: none,
      links: { before: "", linkTo: (path) => `https://app.example.com${path}` },
    },
    messageRefused: () => assert.fail(),
    life: Object.assign(life, { isAnswered: false, heldForGood: () => {}, askedLate: none }),
    hasRight: () => none,
    collections: [],
    services: noServices,
    asRole: none,
    rules: aroundKind.prepare(entries, app).around(found.route),
    ...(!found.route.isOpen && { caller, workspace: "w1" }),
    counts: makeRequestCounts(() => 0),
    who: () => "somebody",
    now: "2026-12-25T09:00:00.000Z",
    statusOf: (code) => statuses[code] ?? 500,
    failed(error) {
      errors.push(error);
      return { code: error instanceof Error && "code" in error ? String(error.code) : "system.unexpected" };
    },
    keepingIgnored: (rule) => ignored.push(rule),
    ...others,
  };
  return { outcome: await runWithRules(found, run), errors, ignored: ignored.length };
}
