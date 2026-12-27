import assert from "node:assert/strict";
import { test } from "node:test";
import { type AroundDefinition, around, route, signed, standardWebhooks } from "@unpublished/contracts";
import { aroundKind } from "@unpublished/routes";
import { foundIn, routerFor, entriesFor as routesOf, app as withoutRoutes } from "../support/routed-app.ts";

const code = () => "";
const routed = (...addresses: readonly Parameters<typeof route>[0][]) => ({
  ...withoutRoutes,
  routes: routesOf(
    ...addresses.map((address) =>
      address.startsWith("GET")
        ? route(address, { handle: code })
        : route(address, { writes: ["project"], action: "project.close", handle: code }),
    ),
  ),
});
const owners = { roles: ["core.owner"] } as const;
const usual = routed("GET /a", "GET /api", "GET /apis/:id");
/** As somebody without TypeScript can write it. */
const written = (...given: readonly unknown[]) => Reflect.apply(around, undefined, given) as AroundDefinition;
const entriesFor = (files: Readonly<Record<string, readonly AroundDefinition[]>>) =>
  Object.entries(files).flatMap(([file, rules]) =>
    rules.map((definition) => ({ kind: "around", name: definition.name, owner: "app", file, definition })),
  );
const said = (rule: AroundDefinition, app = usual) => {
  const entries = entriesFor({ "routes/a.ts": [rule] });
  const [problems, notes] = [aroundKind.check(entries, app), aroundKind.notes(entries, app)];
  return [...problems, ...notes].map(({ message }) => message);
};

test("the files count by their path and a file from top to bottom, whatever the names of the exports", () => {
  const [first, second, third] = [around("*", code), around("/a", code), around("GET /:x", code)];
  const entries = entriesFor({ "routes/b.ts": [third, second], "access/z.ts": [first] });
  const { route: called } = foundIn(routerFor(route("GET /a", { handle: code })), "GET", "/a");
  const names = aroundKind
    .prepare(entries, usual)
    .around(called)
    .map(({ name }) => name);
  assert.deepEqual(names, ["*", "/a", "GET /:x"]);
});

test("a rule that would do nothing at the address of a plugin is refused, and one with code alone says it", () => {
  const would = (name: string) => [
    `The rule around "${name}" would not run for: /api/v1/... (plugin rest).`,
    `The rule around "${name}" does not run for: /api/v1/... (plugin rest).`,
  ];
  for (const name of ["/api/v1/*", "/api/v1/invocies/*", "DELETE /api/v1/invoices/:id", "/api/v1"]) {
    assert.deepEqual(said(around(name, code)), would(name));
  }
  for (const name of ["*", "/api/*", "/:any/:version/*", "POST *"]) {
    assert.deepEqual(said(around(name, { roles: ["core.owner"] })), would(name));
    assert.deepEqual(said(around(name, { limit: "100 per minute" })), would(name));
    assert.deepEqual(said(around(name, code)), would(name).slice(1));
  }
  assert.deepEqual([...said(around("/api", { roles: ["core.owner"] })), ...said(around("/apis/*", code))], []);
});

test("a rule with an address that no route can have, an unknown role or nothing to do is a problem", () => {
  assert.deepEqual(said(written("/a/*", { roles: ["boss"] })), [
    'The rule /a/* is for the role "boss", and the app has no such role.',
  ]);
  for (const wrong of [
    ...["", "a/*", "/a*", "/*/b", "get /a", "GET", "/a/", "/:a/:a"].map((address) => written(address, code)),
    ...["/.auth/*", "/w/harbor/*"].map((address) => written(address, code)), // No rule runs for the framework's own.
    written("/a"),
    written("/a", {}),
    written("/a", { roles: [] }),
    ...["10 per fortnight", "0 per hour", "10/min", "-1 per minute", " 1 per day", 10].map((limit) =>
      written("/a", { limit }),
    ),
    written("/a", { by: "company" }),
    written("/a", { limit: "10 per hour", by: "everybody" }),
    written("/a", code, code),
  ]) {
    assert.equal(said(wrong).length, 1, JSON.stringify(wrong));
  }
});

test("(S) a rule with roles that fits no route is a problem, and one without is told, each with the nearest address", () => {
  const there = routed("GET /internal/stats", "GET /invoices/:id", "DELETE /projects/:project/members");
  const cases: readonly (readonly [wrong: string, nearest: string | undefined])[] = [
    ["/internl/*", "/internal/*"],
    ["GET /internal/stat", "GET /internal/stats"],
    ["/invoice/:number", "/invoices/:id"],
    ["/internal", "/internal/*"],
    ["DELETE /invoices/:id", "GET /invoices/:id"],
    ["DELETE /project/:id/*", "DELETE /projects/:project/*"],
    ["/something/else", undefined],
  ];
  for (const [wrong, nearest] of cases) {
    const outcomes = [around(wrong, owners), around(wrong, { limit: "5 per minute" })].map((rule) => {
      const entries = entriesFor({ "routes/a.ts": [rule] });
      return [aroundKind.check(entries, there), aroundKind.notes(entries, there)].map((all) =>
        all.map(({ code: kind, message, fix }) => [kind, message, fix]),
      );
    });
    const fix = nearest
      ? `write "${nearest}" if you mean that.`
      : "correct the address, or take the rule out until its route is there.";
    const what = (so: string) => [["around.fits_nothing", `The rule around "${wrong}" fits no route, so ${so}.`, fix]];
    assert.deepEqual(outcomes, [
      [what("its roles protect nothing"), []],
      [[], what("it never runs")],
    ]);
  }
});

test("one that stops the app and one that does not are named in one run", () => {
  const there = routed("GET /internal/stats");
  const entries = entriesFor({
    "routes/a.ts": [around("/internl/*", owners), around("/intrnal/*", { limit: "5 per minute" })],
  });
  assert.deepEqual(
    aroundKind.check(entries, there).map(({ message }) => message),
    [
      'The rule around "/internl/*" fits no route, so its roles protect nothing.',
      'The rule around "/intrnal/*" fits no route, so it never runs.',
    ],
  );
});

test("nothing is said of a rule that fits, of one for all routes, and while a route itself has a mistake", () => {
  const there = routed("GET /internal/stats", "GET /projects/:project/page");
  for (const fits of ["/projects/:id/*", "/internal/*", "/:any/stats", "GET /internal/stats", "*", "POST *"]) {
    assert.deepEqual(said(around(fits, owners), { ...there, edges: [] }), []);
  }
  assert.deepEqual(said(around("*", owners), { ...withoutRoutes, edges: [] }), []);
  const broken = { ...there, routes: routesOf(route("GET /internal/:Wrong", { handle: code })) };
  assert.deepEqual(said(around("/internl/*", owners), broken), []);
});

test("(S) a rule with roles over a webhook stops the start, or everybody who sends it would be refused without a word", () => {
  const webhook = route("POST /hooks/payments", {
    from: signed(standardWebhooks, { secret: "env:SECRET" }),
    writes: ["project"],
    action: "project.close",
    runsAs: "core.owner",
    once: () => "1",
    handle: code,
  });
  const there = {
    ...withoutRoutes,
    edges: [],
    routes: routesOf(webhook, route("GET /", { from: "anyone", handle: code }), route("GET /a", { handle: code })),
  };
  const closes = (rule: string, routes: string) =>
    `The rule around "${rule}" asks for a role, so nobody could call: ${routes}. A route with "from" has no caller with a role.`;
  assert.deepEqual(said(around("/hooks/*", owners), there), [closes("/hooks/*", "POST /hooks/payments")]);
  assert.deepEqual(said(around("*", owners), there), [closes("*", "POST /hooks/payments, GET /")]);
  for (const good of [around("/a", owners), around("/hooks/*", { limit: "5 per minute" }), around("*", code)]) {
    assert.deepEqual(said(good, there), [], good.name);
  }
});
