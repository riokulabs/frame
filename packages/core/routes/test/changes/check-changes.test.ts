// What stops the start when an app changes an address of a plugin, and what is left afterwards.
import assert from "node:assert/strict";
import { test } from "node:test";
import { around, extend, remove, replace, route } from "@unpublished/contracts";
import { aroundKind, type RoutedApp, routeKind } from "@unpublished/routes";
import { app } from "../support/routed-app.ts";

const at = (method: string, below: string, offers: string) => ({
  address: `${method} /api/v1/projects${below}`,
  offers,
});
const edges = [
  {
    plugin: "rest",
    address: "/api/v1",
    routes: [
      at("GET", "", "project.read"),
      at("POST", "", "project.create"),
      at("POST", "/.query", "project.read"),
      at("GET", "/{id}", "project.read"),
      at("DELETE", "/{id}", "project.delete"),
    ],
  },
  { plugin: "silent", address: "/api/silent" },
];
const one = "/api/v1/projects/:id";
const handle = () => "ours";
const after = () => undefined;
type Changing = RoutedApp["changes"][number]["definition"];

function changed(...definitions: readonly Changing[]) {
  const changes = definitions.map((definition, index) => ({
    kind: definition.kind,
    name: definition.name,
    owner: "app",
    definition,
    file: `routes/${String.fromCharCode(97 + index)}.ts`,
  }));
  const own = changes.flatMap(({ definition, ...entry }) =>
    definition.kind === "replace" || definition.kind === "route" ? [{ ...entry, kind: "route", definition }] : [],
  );
  const actions = [{ name: "project.clean", calls: ["project.delete"] }];
  const known = { ...app, edges, actions, changes: changes.filter(({ kind }) => kind !== "route") };
  return { known, own };
}
const problemsOf = (...definitions: readonly Changing[]) => {
  const { known, own } = changed(...definitions);
  return routeKind.check(own, known).map(({ code, message, where, fix }) => [code, ...where, message, fix]);
};

test("a change that fits no address, or stands in the way of another one, stops the start with its files", () => {
  const cases: readonly (readonly [readonly Changing[], ...string[]])[] = [
    [
      [remove("DELETE /api/v1/project/:id")],
      "route.unknown",
      "routes/a.ts",
      "No plugin of this app answers at DELETE /api/v1/project/:id, so there is nothing to remove.",
      'write "DELETE /api/v1/projects/:id" if you mean that.',
    ],
    [
      [replace(`GET ${one}`, { handle }), replace("GET /api/v1/projects/:project", { handle })],
      "route.taken",
      "routes/a.ts",
      "routes/b.ts",
      "Several change one address: replace GET /api/v1/projects/:id, replace GET /api/v1/projects/:project.",
      "keep one of them. Only extend can stand several times at one address, and only beside others of its kind.",
    ],
    [
      [extend(`GET ${one}`, { after }), remove(`GET ${one}`)],
      "route.taken",
      "routes/a.ts",
      "routes/b.ts",
      "Several change one address: extend GET /api/v1/projects/:id, remove GET /api/v1/projects/:id.",
      "keep one of them. Only extend can stand several times at one address, and only beside others of its kind.",
    ],
    [
      [Reflect.apply(extend, undefined, [`DELETE ${one}`, { after }])],
      "route.invalid",
      "routes/a.ts",
      "extend stands at DELETE /api/v1/projects/:id, which changes something. That cannot be done yet.",
      "take it out, or write a route of your own with replace.",
    ],
    [
      [Reflect.apply(extend, undefined, [`GET ${one}`, { before: after }])],
      "route.invalid",
      "routes/a.ts",
      "extend at GET /api/v1/projects/:id has a wrong form.",
      'write extend("GET /api/v1/projects/:id", { after: ({ answer }) => ... }).',
    ],
    [
      [route("GET /hello", { handle }), remove("GET /hello")],
      "route.invalid",
      "routes/b.ts",
      "GET /hello is a route of the app itself, so remove is not for it.",
      "change the route where it is written.",
    ],
    [
      [remove("GET /api/silent/x")],
      "route.unknown",
      "routes/a.ts",
      "The plugin silent does not say which addresses it has, so remove cannot change GET /api/silent/x.",
      "take it out, or ask the author of the plugin for it.",
    ],
    [
      // As for each own route: nobody has said who may do this.
      [replace("POST /api/v1/projects", { handle })],
      "route.invalid",
      "routes/a.ts: POST /api/v1/projects: roles",
      "roles is missing. A route with this method may do something outside of the app, and nobody said who may.",
      'name the roles that may call it, such as roles: ["accountant"].',
    ],
  ];
  for (const [definitions, ...problem] of cases) {
    assert.deepEqual(problemsOf(...definitions), [problem]);
  }
  assert.deepEqual(problemsOf(extend(`GET ${one}`, { after }), extend(`GET ${one}`, { after })), []);
});

test("(S) nobody reaches the old address in another way, and what is left is named", () => {
  const { known, own } = changed(
    replace("GET /api/v1/projects/:project", { handle }),
    remove("DELETE /api/v1/projects/:id"),
    remove("POST /api/v1/projects/.query"),
  );
  assert.deepEqual(routeKind.check(own, known), []);
  const { find, changed: addresses } = routeKind.prepare(own, known);
  const asked = (method: string, ...below: string[]) => {
    const path = ["api", "v1", "projects", ...below];
    const found = addresses.isTaken(method, path) ? find(method, path) : "the plugin";
    return found !== undefined && typeof found !== "string" && "route" in found ? [...found.parts] : found;
  };
  assert.deepEqual(
    [asked("GET", "7"), asked("HEAD", "7"), asked("DELETE", "7"), asked("PUT", "7"), asked("POST", ".query")],
    [[["project", "7"]], [["project", "7"]], { allowed: ["GET", "HEAD"] }, { allowed: ["GET", "HEAD"] }, undefined],
  );
  assert.deepEqual([asked("GET"), asked("POST")], ["the plugin", "the plugin"]);
  assert.deepEqual(
    addresses.left.map(({ name }) => name),
    ["GET /api/v1/projects", "POST /api/v1/projects"],
  );
  const other = routeKind.notes(own, known).filter(({ code }) => code === "route.other_ways");
  assert.deepEqual(
    other.map(({ message }) => message),
    [
      "GET /api/v1/projects/:project has a route of the app, and whoever has the right project.read still gets there by: GET /api/v1/projects.",
      "DELETE /api/v1/projects/:id is closed, and whoever has the right project.delete still gets there by: the action project.clean.",
      "POST /api/v1/projects/.query is closed, and whoever has the right project.read still gets there by: GET /api/v1/projects.",
    ],
  );
  // A route that calls the old action is no other way to the address where it stands.
  const calling = { writes: [], action: "project.clean", calls: ["project.delete"], handle } as const;
  const inPlace = changed(replace(`DELETE ${one}`, calling));
  assert.deepEqual(
    routeKind.notes(inPlace.own, inPlace.known).filter(({ code }) => code === "route.other_ways"),
    [],
  );
  // Files can be loaded in any order.
  const adding = changed(extend(`GET ${one}`, { after }), extend("GET /api/v1/projects/:other", { after })).known;
  const late = routeKind.prepare([], { ...adding, changes: adding.changes.toReversed() }).changed;
  const files = late.extensionsAt("HEAD", ["api", "v1", "projects", "7"]).map(({ file }) => file);
  assert.deepEqual(files, ["routes/a.ts", "routes/b.ts"]);
  // A rule runs at an address that is ours now, and nowhere else at a plugin.
  const refused = (address: string, at = known) =>
    aroundKind.check(entriesOfRules(address), at).map(({ code }) => code);
  assert.deepEqual(
    [refused(`GET ${one}`), refused(one), refused("GET /api/v1/projects")],
    [[], [], ["around.not_covered"]],
  );
  // One that is only extended is still the plugin's.
  assert.deepEqual(refused(`GET ${one}`, adding), ["around.not_covered"]);
});

const entriesOfRules = (address: string) => {
  const definition = around(address, { limit: "1 per minute" });
  return [{ kind: "around", name: address, owner: "app", file: "routes/r.ts", definition }];
};
