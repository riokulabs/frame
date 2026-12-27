import assert from "node:assert/strict";
import { test } from "node:test";
import {
  id,
  money,
  type RouteDefinition,
  route,
  type Secret,
  type StandardSchema,
  signature,
  signed,
  standardWebhooks,
  string,
  text,
  unchecked,
} from "@unpublished/contracts";
import { routeKind } from "@unpublished/routes";
import { app, entriesFor } from "./support/routed-app.ts";

const handle = () => "";
const schema = { "~standard": { version: 1, vendor: "test", validate: () => ({ value: 1 }) } };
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
    colour: "red",
    params: { project: id("projekt"), other: text(), price: 5 },
    rounds: { net: { digits: 2 } },
  });
  assert.deepEqual(messagesOf(wrong), [
    ["route.invalid", "from has a wrong form."],
    ["route.invalid", "params.project.collection names projekt, and no collection has this name."],
    ["route.invalid", "params.other is no part of the address."],
    ["route.invalid", "params.price has a wrong form."],
    ["route.invalid", "rounds.net.rule is missing."],
    ["route.invalid", "handle is missing."],
    ["route.invalid", "colour is unknown."],
  ]);
});

test("what comes in has to have a form that can come in there", () => {
  const schema = { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) } } as const;
  assert.deepEqual(
    messagesOf(written("GET /x", { query: { price: money() }, body: schema, otherQuery: true, handle })),
    [
      ["route.invalid", "query.price cannot stand in an address as one text."],
      ["route.invalid", "otherQuery has a wrong form."],
      ["route.invalid", "body stands at a route with GET, which has none."],
    ],
  );
  const greeting = { from: "anyone", who: "optional", handle };
  for (const wrong of [written("QUERY /x", greeting), written("GET /x", { ...greeting, from: undefined })]) {
    assert.deepEqual(messagesOf(wrong), [
      ["route.invalid", "who is only for a route with GET that is open to anybody."],
    ]);
  }
  assert.deepEqual(messagesOf(written("QUERY /x", { query: schema, body: schema, otherQuery: "ignore", handle })), [
    ["route.invalid", "otherQuery stands beside a schema of another library, which decides itself about other values."],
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
  // biome-ignore lint/suspicious/noSparseArray: this is the mistake.
  assert.deepEqual(messagesOf(written("GET /x", { roles: ["core.owner", , "accountant"], handle })), [
    ["route.invalid", "roles has a wrong form."],
  ]);
  assert.deepEqual(messagesOf(written("GET /x", { from: "anyone", roles: ["core.owner"], handle })), [
    ["route.invalid", 'roles stands beside "from".'],
  ]);
});

test("an address that is taken by another route or by a plugin is a problem with each file", () => {
  const taken = problemsOf([
    route("GET /projects/:a", { handle }),
    route("GET /projects/:b", { handle }),
    route("QUERY /projects/:b", { handle }),
    route("GET /api/v1/projects", { handle }),
    route("GET /api/v2", { handle }),
  ]);
  assert.deepEqual(
    taken.map(({ code, message, where }) => [code, message, where]),
    [
      [
        "route.taken",
        "These routes fit the same requests: GET /projects/:a, GET /projects/:b.",
        ["routes/a.ts", "routes/b.ts"],
      ],
      [
        "route.taken",
        "The plugin rest answers at /api/v1, so nobody reaches the route GET /api/v1/projects.",
        ["routes/d.ts"],
      ],
    ],
  );
});

test("the routes of an app that is only checked answer nothing, because nobody knows where it will run", () => {
  const entries = entriesFor(route("GET /hello", { from: "anyone", handle }));
  const checked = { ...app, mode: "not known" } as const;
  assert.deepEqual(routeKind.check(entries, checked), []);
  assert.throws(() => routeKind.prepare(entries, checked).find("GET", ["hello"]), TypeError);
});

test("(S) a route runs as a role that the app defines, never as an owner or as the role of a plugin", () => {
  for (const runsAs of ["core.owner", "mail.system", "acountant"]) {
    assert.deepEqual(messagesOf(route("GET /x", { runsAs, handle })), [
      ["route.invalid", `The route GET /x runs as "${runsAs}", and that is no role of the app that code can have.`],
    ]);
  }
  const asRole = route("GET /x/:project", { params: { project: id("project", { asRole: true }) }, handle });
  assert.deepEqual(messagesOf(asRole), [["route.invalid", "params.project says asRole, and the route has no role."]]);
  // What names a record is only known of a field, and the caller has to be allowed to read that record.
  const undescribed = route("QUERY /x/:project", { runsAs: "accountant", body: schema as StandardSchema, handle });
  assert.deepEqual(messagesOf(undescribed), [
    ["route.invalid", "params.project is missing, and the route reads as a role."],
    ["route.invalid", "body is a schema of another library, and nobody knows which records it names."],
  ]);
  assert.deepEqual(messagesOf(route("GET /x/:page", { from: "anyone", runsAs: "accountant", handle })), []);
});

test("(S) a signed route that could pay twice, or whose secret is no key, does not start, and no text shows the secret", () => {
  const from = signed(standardWebhooks, { secret: "env:SECRET" });
  const change = { from, writes: ["project"], action: "project.pay", runsAs: "accountant", once: () => "1", handle };
  const wrong: [code: object, ...messages: string[]][] = [
    [{ ...change, once: undefined }, "once is missing. Senders send a message again if they get no answer."],
    [
      { from, once: () => "1", handle },
      "once is only for a route that changes records. The ID is saved with the change.",
    ],
    [{ ...change, runsAs: undefined }, "runsAs is missing. Nobody is signed in who could have a right."],
    [
      { ...change, from: signed(standardWebhooks, { secret: "whsec_hunter2" as "env:X" }) },
      "The route POST /x does not name the place of its secret.",
    ],
    [
      { ...change, from: signed(signature({ header: "x", encoding: "hex", signs: "v0" }), { secret: "env:SECRET" }) },
      'from has a signature whose "signs" does not have {body} once.',
    ],
    [{ from: "anyone", ignore: () => true, handle }, "ignore is only for signed messages."],
    [{ from: "anyone", body: unchecked(), handle }, "body is unchecked, and anybody could have written it."],
  ];
  for (const [code, ...messages] of wrong) {
    const asWritten = Object.fromEntries(Object.entries(code).filter(([, value]) => value !== undefined));
    const found = problemsOf([written("POST /x", asWritten)]);
    assert.deepEqual(
      found.map(({ message }) => message),
      messages,
    );
    assert.doesNotMatch(JSON.stringify(found), /hunter2/u);
  }
  const signedRoute = written("POST /x", change);
  // The address would be all that names a company, and nobody has signed that.
  assert.match(
    problemsOf([signedRoute], { workspaces: "many" })
      .map(({ message }) => message)
      .join(),
    /^This app has many workspaces, and the route POST \/x does not say for which one a message is\.$/u,
  );
  assert.deepEqual(
    problemsOf([signedRoute], { isAllowed: () => false }).map(({ message }) => message),
    ['The role "accountant" may not do project.pay, so the route POST /x could change nothing.'],
  );
  const secretOf = (text: string) =>
    new Map([["env:SECRET", { ok: true, secret: { reveal: () => text } as Secret } as const]]);
  const [weak, ...others] = problemsOf([signedRoute], { secrets: secretOf("whsec_hunter2") });
  assert.deepEqual(
    [weak?.message, others],
    ["The secret of the route POST /x cannot be used: it cannot be a key for this signature.", []],
  );
  const missing = new Map([
    ["env:SECRET", { ok: false, reason: "there is no such variable", fix: "set env:SECRET." } as const],
  ]);
  assert.deepEqual(
    problemsOf([signedRoute], { secrets: missing }).map(({ message, fix }) => [message, fix]),
    [["The secret of the route POST /x cannot be used: there is no such variable.", "set env:SECRET."]],
  );
  assert.deepEqual(problemsOf([signedRoute], { secrets: secretOf("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw") }), []);
});

test("a route that changes records says what it changes and how that is called, and nothing can be read in two ways", () => {
  const change = { writes: ["project"], action: "project.rename", handle };
  const wrong: [string, object, ...string[]][] = [
    ["GET /a", change, "writes stands at a route with GET."],
    ["POST /a", { ...change, action: 5 }, "action has a wrong form."],
    ["POST /a", { writes: ["project"], handle }, "action is missing."],
    [
      "POST /a",
      { roles: ["core.owner"], action: "project.rename", handle },
      "action is only for a route that changes records.",
    ],
    [
      "POST /a",
      { ...change, from: "anyone" },
      "limit is missing. Anybody could save here as often as they like.",
      "runsAs is missing. Nobody is signed in here, so a role has to have the right to save.",
    ],
    ["POST /:name", { ...change, body: { name: string() } }, "body.name has the same name as one in params."],
    [
      "POST /a",
      { ...change, body: schema },
      "body is a schema of another library, and that cannot stand beside writes yet.",
    ],
  ];
  for (const [address, code, ...messages] of wrong) {
    const found = messagesOf(written(address, code)).map(([, message]) => message);
    assert.deepEqual(found, messages, JSON.stringify([address, messages]));
  }
  assert.deepEqual(messagesOf(written("POST /a", change)), []);
  // Nobody can call it until a role allows its action, so somebody should hear of that.
  const entries = entriesFor(written("POST /a", change), written("POST /b", { ...change, action: "project.forget" }));
  assert.deepEqual(
    routeKind.notes(entries, app).map(({ code, message }) => [code, message]),
    [["route.for_nobody", "Nobody can call these routes, because no role allows their action: POST /b."]],
  );
});
