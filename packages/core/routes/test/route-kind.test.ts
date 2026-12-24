import assert from "node:assert/strict";
import { test } from "node:test";
import { id, money, type RouteDefinition, route, text } from "@unpublished/contracts";
import { routeKind } from "@unpublished/routes";
import { app, entriesFor } from "./support/routed-app.ts";

const handle = () => "";
/** As somebody without TypeScript can write it. */
const written = (address: unknown, code: unknown) =>
  Reflect.apply(route, undefined, [address, code]) as RouteDefinition;
const problemsOf = (definitions: readonly RouteDefinition[], changed: Partial<typeof app> = {}) =>
  routeKind.check(entriesFor(...definitions), { ...app, ...changed });
const messagesOf = (...definitions: readonly RouteDefinition[]) =>
  problemsOf(definitions).map(({ code, message }) => [code, message]);

test("a wrong address is a problem that says which part", () => {
  const invalid = "route.invalid";
  const cases: readonly (readonly [address: string, code: string, message: string])[] = [
    ["/hello", invalid, 'The route has the address "/hello", which has another form.'],
    ["get /hello", invalid, 'The route has the address "get /hello", which has another form.'],
    ["GET  /hello", invalid, 'The route has the address "GET  /hello", which has another form.'],
    ["GET /hello/", invalid, 'The route has an address with the part "".'],
    ["GET /a%2Fb", invalid, 'The route has an address with the part "a%2Fb".'],
    ["GET /:Name", invalid, 'The route has an address with the part ":Name".'],
    ["GET /../x", "route.taken", 'The route has the address "GET /../x", which belongs to the framework.'],
    ["GET /.auth/x", "route.taken", 'The route has the address "GET /.auth/x", which belongs to the framework.'],
    ["GET /w/x", "route.taken", 'The route has the address "GET /w/x", which belongs to the framework.'],
    ["GET /:a/:a", invalid, "The route has :a twice in its address."],
  ];
  for (const [address, code, message] of cases) {
    assert.deepEqual(messagesOf(written(address, { handle })), [[code, message]], address);
  }
});

test("a definition with several mistakes gives them all at once", () => {
  const wrong = written("GET /projects/:project", {
    from: "everybody",
    writes: ["project"],
    params: { project: id("projekt"), other: text(), price: 5 },
  });
  assert.deepEqual(messagesOf(wrong), [
    ["route.invalid", "from has a wrong form."],
    ["route.invalid", "params.project.collection names projekt, and no collection has this name."],
    ["route.invalid", "params.other is no part of the address."],
    ["route.invalid", "params.price has a wrong form."],
    ["route.invalid", "handle is missing."],
    ["route.invalid", "writes is unknown."],
  ]);
});

test("a type with several values cannot stand in one part of an address", () => {
  assert.deepEqual(messagesOf(route("GET /over/:price", { params: { price: money() }, handle })), [
    ["route.invalid", "params.price cannot stand in one part of an address."],
  ]);
});

test("a route for members that may do something outside has to name roles that there are", () => {
  assert.deepEqual(messagesOf(route("POST /refund", { handle })), [
    [
      "route.invalid",
      "roles is missing. A route with this method may do something outside of the app, and nobody said who may.",
    ],
  ]);
  const [problem] = problemsOf([route("POST /refund", { roles: ["acountant"], handle })]);
  assert.deepEqual(problem, {
    code: "route.invalid",
    message: 'The route POST /refund is for the role "acountant", and the app has no such role.',
    where: ["routes/a.ts"],
    fix: 'write "accountant" if you mean that.',
  });
  assert.deepEqual(messagesOf(written("GET /x", { from: "anyone", roles: ["owner"], handle })), [
    ["route.invalid", 'roles stands beside "from".'],
  ]);
});

test("two routes that fit the same requests are one problem with both files", () => {
  const taken = problemsOf([
    route("GET /projects/:a", { handle }),
    route("GET /projects/:b", { handle }),
    route("QUERY /projects/:b", { handle }),
  ]);
  assert.deepEqual(
    taken.map(({ code, message, where }) => [code, message, where]),
    [
      [
        "route.taken",
        "These routes fit the same requests: GET /projects/:a, GET /projects/:b.",
        ["routes/a.ts", "routes/b.ts"],
      ],
    ],
  );
});

test("no route stands below the address of a plugin, and one beside it may", () => {
  assert.deepEqual(messagesOf(route("GET /api/v1/projects", { handle }), route("GET /api/v2", { handle })), [
    ["route.taken", "The plugin rest answers at /api/v1, so nobody reaches the route GET /api/v1/projects."],
  ]);
});

test("in production, one refusal names all open routes", () => {
  const routes = [
    route("GET /hello", { from: "anyone", handle }),
    route("GET /members", { handle }),
    route("GET /bye", { from: "anyone", handle }),
  ];
  assert.deepEqual(
    problemsOf(routes, { mode: "production" }).map(({ code, message, where }) => [code, message, where]),
    [
      [
        "route.open_not_ready",
        "Anybody can call these routes, and nothing limits yet how often: GET /hello, GET /bye.",
        ["routes/a.ts", "routes/c.ts"],
      ],
    ],
  );
  assert.deepEqual(problemsOf(routes), []);
});

test("the notes name each open route, and each that every member can call", () => {
  const notes = routeKind.notes(
    entriesFor(
      route("GET /hello", { from: "anyone", handle }),
      route("GET /all", { handle }),
      route("GET /some", { roles: ["owner"], handle }),
    ),
    app,
  );
  assert.deepEqual(
    notes.map(({ code, message, where }) => [code, message, where]),
    [
      ["route.open", "Anybody can call these routes, also without a sign-in: GET /hello.", ["routes/a.ts"]],
      ["route.for_all_members", "Every member can call these routes: GET /all.", ["routes/b.ts"]],
    ],
  );
});
