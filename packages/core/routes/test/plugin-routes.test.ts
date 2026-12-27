// Routes that plugins bring: what stops the start, and what the app changes there.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AroundDefinition,
  around,
  extend,
  type Opened,
  type RegistryEntry,
  type RemoveDefinition,
  type RouteDefinition,
  remove,
  replace,
  route,
  signed,
  standardWebhooks,
} from "@unpublished/contracts";
import { aroundKind, type RoutedApp, routeKind } from "@unpublished/routes";
import { app } from "./support/routed-app.ts";

const handle = () => "";
type Changing = RoutedApp["changes"][number]["definition"];
type Definition = Changing | RemoveDefinition | RouteDefinition;
/** Whose routes these are: `app`, or the key of a plugin. */
type Brought = readonly [owner: string, ...definitions: readonly Definition[]];

function started(...all: readonly Brought[]) {
  const entries = all.flatMap(([owner, ...definitions]) =>
    definitions.map((definition, index) => ({
      kind: definition.kind,
      name: definition.name,
      owner,
      definition,
      file: owner === "app" ? `routes/${index}.ts` : `${owner}: contributes[${index}]`,
    })),
  );
  const changes = entries.filter(({ kind }) => kind !== "route") as RoutedApp["changes"];
  const routes = entries
    .filter(({ kind }) => kind === "route" || kind === "replace")
    .map((entry) => ({ ...entry, kind: "route" })) as readonly RegistryEntry<RouteDefinition>[];
  const isB = all.some(([owner]) => owner === "b");
  const opened: RoutedApp["opened"] = isB
    ? [{ plugin: "b", package: "b", routes: { "DELETE /surveys/:id": { from: "anyone" } } }]
    : [];
  return { routes, known: { ...app, changes, opened } };
}
const messagesOf = (...all: readonly Brought[]) => {
  const { routes, known } = started(...all);
  return routeKind.check(routes, known).map(({ message, where }) => [message, ...where]);
};
const answering = (router: ReturnType<typeof routeKind.prepare>, method: string, path: string) => {
  const found = router.find(method, path.split("/").slice(1));
  return found && ("allowed" in found ? found.allowed : (found.route.plugin ?? "app"));
};

test("(S) two routes at one address stop the start and are both named, until the app replaces or removes one", () => {
  const ofA = ["a", route("GET /surveys/:id", { handle })] as const;
  const ofB = [
    "b",
    route("GET /surveys/:name", { handle }),
    route("DELETE /surveys/:id", { from: "anyone", handle }),
  ] as const;
  const own = ["app", route("GET /surveys/:survey", { handle })] as const;
  const taken = (...names: string[]) => `These routes fit the same requests: ${names.join(", ")}.`;
  const [first, second] = ["GET /surveys/:id of the plugin a", "GET /surveys/:name of the plugin b"];
  assert.deepEqual(messagesOf(ofA, ofB), [[taken(first, second), "a: contributes[0]", "b: contributes[0]"]]);
  assert.deepEqual(messagesOf(ofB, ofA), [[taken(second, first), "b: contributes[0]", "a: contributes[0]"]]);
  assert.deepEqual(messagesOf(own, ofA), [[taken("GET /surveys/:survey", first), "routes/0.ts", "a: contributes[0]"]]);

  const cases: readonly [Brought, get: string | undefined][] = [
    [["app", replace("GET /surveys/:id", { handle })], "app"],
    [["app", remove("GET /surveys/:id")], undefined],
  ];
  for (const [change, get] of cases) {
    const { routes, known } = started(change, ofA, ofB);
    assert.deepEqual(routeKind.check(routes, known), []);
    const router = routeKind.prepare(routes, known);
    // The other method there still belongs to its plugin.
    assert.deepEqual(answering(router, "GET", "/surveys/1"), get ?? ["DELETE"]);
    assert.equal(answering(router, "DELETE", "/surveys/1"), "b");
  }
});

test("(S) what the app removes below the address of an edge stays closed, also when another plugin brings a route there", () => {
  const edges: RoutedApp["edges"] = [
    { plugin: "rest", address: "/api/v1", routes: [{ address: "GET /api/v1/notes", offers: "note.read" }] },
    { plugin: "silent", address: "/old" },
  ];
  const closing = started(
    ["app", remove("GET /api/v1/notes")],
    ["a", route("GET /api/v1/notes", { runsAs: "a.system", handle })], // Closed, so it is in nobody's way.
  );
  const known = { ...closing.known, edges };
  assert.deepEqual(routeKind.check(closing.routes, known), []);
  const router = routeKind.prepare(closing.routes, known);
  assert.ok(router.changed.isTaken("GET", ["api", "v1", "notes"]));
  assert.equal(answering(router, "GET", "/api/v1/notes"), undefined);
  // Nobody knows what the other one has there, so nobody could say that it is closed.
  const silent = started(
    ["app", remove("GET /old/notes")],
    ["a", route("GET /old/notes", { runsAs: "a.system", handle })],
  );
  assert.deepEqual(
    routeKind.check(silent.routes, { ...silent.known, edges }).map(({ code }) => code),
    ["route.unknown"],
  );
});

test("(S) a route of a plugin says nothing that only the app may say", () => {
  const wrong: readonly [RouteDefinition, message: string][] = [
    [
      route("GET /a", { roles: ["accountant"], handle }),
      "roles stands in a plugin, which does not know the roles of the app.",
    ],
    [
      route("GET /a", { runsAs: "accountant", handle }),
      'The route GET /a runs as "accountant", and that is no role that this plugin can have.',
    ],
    [route("GET /.auth/a", { handle }), 'The route has the address "GET /.auth/a", which belongs to the framework.'],
    [
      route("GET /api/v1/a", { handle }),
      "The plugin rest answers at /api/v1, so nobody reaches the route GET /api/v1/a.",
    ],
  ];
  for (const [definition, message] of wrong) {
    const [[found, ...where] = [], ...others] = messagesOf(["a", definition]);
    assert.deepEqual([found, others], [message, []]);
    assert.match(String(where), /^a: contributes\[0\]/u);
  }
  const mine = route("GET /a", { runsAs: "a.system", handle });
  assert.deepEqual(messagesOf(["a", mine]), []);
  const extended = messagesOf(["app", extend("GET /a", { after: () => undefined })], ["a", mine]);
  assert.deepEqual(extended, [
    ["extend stands at GET /a, which is a route that a plugin brings. That cannot be done yet.", "routes/0.ts"],
  ]);
});

test("(S) a rule of the app at a wide address stands around a route that a plugin brings", () => {
  const { routes, known } = started(["a", route("GET /internal/surveys", { handle })]);
  const rule = around("/internal/*", { roles: ["accountant"] });
  const entry: RegistryEntry<AroundDefinition> = {
    kind: "around",
    name: rule.name,
    owner: "app",
    file: "routes/0.ts",
    definition: rule,
  };
  assert.deepEqual(aroundKind.check([entry], { ...known, routes }), []);
  const [brought = assert.fail()] = routeKind.prepare(routes, known).routes;
  const rules = aroundKind.prepare([entry], known).around(brought);
  assert.deepEqual(
    rules.map(({ roles }) => roles),
    [["accountant"]],
  );
});

test("(S) a route that needs a yes of the app is closed until the yes says the same as the route", () => {
  const page = route("GET /files/new", { from: "anyone", handle });
  const reading = route("GET /files/new", { from: "anyone", runsAs: "a.system", handle });
  const forMembers = route("GET /files/new", { runsAs: "a.system", handle });
  const [anyone, runsAs] = [{ from: "anyone" }, { runsAs: true }] as const;
  const wide = ["app", route("GET /files/:name", { handle }), route("GET /files/old", { handle })] as const;
  const cases: readonly [brought: RouteDefinition, yes: Opened | undefined, answers: string][] = [
    [page, undefined, "app"],
    [page, anyone, "a"],
    [page, runsAs, "app"],
    [reading, anyone, "app"], // An update gave an open page the role of the plugin.
    [reading, { ...anyone, ...runsAs }, "a"],
    [page, { ...anyone, ...runsAs }, "app"], // A yes for more than there is, as after an update that needs less.
    [forMembers, undefined, "app"], // Otherwise a guest would read all that the plugin may read.
    [forMembers, runsAs, "a"],
  ];
  for (const [brought, yes, answers] of cases) {
    const { routes, known } = started(["a", brought], wide);
    const opened = [{ plugin: "a", package: "@example/a", routes: yes ? { [brought.name]: yes } : {} }];
    assert.deepEqual(routeKind.check(routes, { ...known, opened }), []);
    const router = routeKind.prepare(routes, { ...known, opened });
    assert.equal(answering(router, "GET", "/files/new"), answers);
    const notes = routeKind.notes(routes, { ...known, opened }).filter(({ code }) => code === "route.closed");
    assert.equal(notes.length, answers === "app" ? 1 : 0);
  }

  // One method and one address: the neighbours stay closed, and are not there.
  const neighbors = [
    route("POST /files/new", { from: "anyone", handle }),
    route("GET /open", { from: "anyone", handle }),
  ];
  const { routes, known } = started(["a", page, ...neighbors], ["app", route("GET /open", { handle })]);
  const opened = [{ plugin: "a", package: "@example/a", routes: { "GET /files/new": anyone } }];
  assert.deepEqual(routeKind.check(routes, { ...known, opened }), []);
  const router = routeKind.prepare(routes, { ...known, opened });
  assert.deepEqual(answering(router, "POST", "/files/new"), ["GET", "HEAD"]);
  assert.equal(answering(router, "GET", "/open"), "app");
  const [note] = routeKind.notes(routes, { ...known, opened }).filter(({ code }) => code === "route.closed");
  assert.deepEqual(note, {
    code: "route.closed",
    message:
      "The route POST /files/new of the plugin a is closed, because the app has not opened it. In the plugin, anybody may call it.",
    where: ["a: contributes[1]"],
    fix: 'if you want that, write "POST /files/new": {"from":"anyone"} under "mayOpen" for "@example/a" in app.config.json.',
  });

  // Once both are open, they are two at one address.
  const both = [{ plugin: "a", package: "@example/a", routes: { "GET /open": anyone } }];
  assert.deepEqual(
    routeKind.check(routes, { ...known, opened: both }).map(({ code }) => code),
    ["route.taken"],
  );
  const alone = started(["a", page]);
  assert.equal(answering(routeKind.prepare(alone.routes, alone.known), "GET", "/files/new"), undefined);
});

test("(S) a yes that is left over stops the start, and what the app has replaced or removed needs none", () => {
  const anyone = { from: "anyone" } as const;
  const page = route("GET /files/new", { from: "anyone", handle });
  for (const change of [replace("GET /files/new", { handle }), remove("GET /files/new")]) {
    const { routes, known } = started(["app", change], ["a", page]);
    assert.deepEqual(routeKind.check(routes, known), []);
    assert.deepEqual(
      routeKind.notes(routes, known).filter(({ code }) => code === "route.closed"),
      [],
    );
    const opened = [{ plugin: "a", package: "@example/a", routes: { "GET /files/new": anyone } }];
    assert.deepEqual(
      routeKind.check(routes, { ...known, opened }).map(({ message }) => message),
      ['"mayOpen" names the route GET /files/new of @example/a, which the app has replaced or removed.'],
    );
  }
  const old = [{ plugin: "a", package: "@example/a", routes: { "GET /gone": anyone, "GET /plain": anyone } }];
  const plain = started(["a", route("GET /plain", { handle })]);
  assert.deepEqual(
    routeKind.check(plain.routes, { ...plain.known, opened: old }).map(({ code, message }) => [code, message]),
    [
      ["app.invalid_config", '"mayOpen" names the route GET /gone of @example/a, which this plugin does not have.'],
      ["app.invalid_config", '"mayOpen" names the route GET /plain of @example/a, which needs no yes.'],
    ],
  );
});

test("(S) the secret of a signed route of a plugin is a setting of its own, and no other place", () => {
  const hook = (secret: `env:${string}` | `setting:${string}`) =>
    route("POST /a", {
      from: signed(standardWebhooks, { secret }),
      once: false,
      runsAs: "a.system",
      action: "note.take",
      writes: ["project"],
      handle,
    });
  const yes = { from: "signed", runsAs: true } as const;
  const problemsOf = (
    owner: string,
    definition: RouteDefinition,
    given?: Opened,
    secrets: RoutedApp["secrets"] = new Map(),
  ) => {
    const { routes, known } = started([owner, definition]);
    const opened = [{ plugin: "a", package: "a", routes: given ? { "POST /a": given } : {} }];
    const roles = [...known.roles, "a.system"];
    return routeKind.check(routes, { ...known, roles, opened, secrets }).map(({ message }) => message);
  };
  const ofPlugin = "The route POST /a does not name a setting of its plugin as the place of its secret.";
  assert.deepEqual(problemsOf("a", hook("env:SECRET"), yes), [ofPlugin]);
  assert.deepEqual(problemsOf("a", hook("env:SECRET")), [ofPlugin]); // Also while it is closed.
  // Nobody would look for this one, and the app would run without a key.
  assert.deepEqual(problemsOf("a", hook("setting:web\nhook"), yes), [ofPlugin]);
  assert.deepEqual(problemsOf("app", hook("setting:key")), [
    "The route POST /a does not name the place of its secret.",
  ]);

  const found = (text: string) => ({ ok: true, secret: { reveal: () => text } }) as const;
  const key = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
  const own = new Map([["a:setting:key", found(key)]]);
  assert.deepEqual(problemsOf("a", hook("setting:key"), yes, own), []);
  const wrong = new Map([["a:setting:key", found("hunter2")]]);
  assert.deepEqual(problemsOf("a", hook("setting:key"), yes, wrong), [
    "The secret of the route POST /a cannot be used: it cannot be a key for this signature.",
  ]);
  // A closed one needs no secret yet. An old yes for signed messages opens nothing to anybody.
  assert.deepEqual(problemsOf("a", hook("setting:key"), undefined, wrong), []);
  const { routes, known } = started(["a", route("POST /a", { from: "anyone", handle })]);
  const opened = [{ plugin: "a", package: "a", routes: { "POST /a": { from: "signed" } as const } }];
  assert.equal(answering(routeKind.prepare(routes, { ...known, opened }), "POST", "/a"), undefined);
});

test("a rule fits a route of a plugin also while it is closed or was replaced, and not once it is removed", () => {
  const brought = route("GET /surveys/:id", { from: "anyone", handle });
  const saidOf = (...changes: readonly Definition[]) => {
    const { routes, known } = started(["app", ...changes], ["a", brought]);
    const rule = around("/surveys/*", { limit: "5 per minute" });
    const entry = { kind: "around", name: rule.name, owner: "app", file: "routes/9.ts", definition: rule };
    const ofRoutes = routes.filter(({ owner }) => owner !== "app");
    return aroundKind.notes([entry], { ...known, routes: ofRoutes, edges: [] }).map(({ code }) => code);
  };
  assert.deepEqual(saidOf(), []);
  assert.deepEqual(saidOf(replace("GET /surveys/:id", { handle })), []);
  assert.deepEqual(saidOf(remove("GET /surveys/:id")), ["around.fits_nothing"]);
});
