import assert from "node:assert/strict";
import { test } from "node:test";
import { boolean, id, integer, type ReadCollection, type RouteDefinition, route } from "@unpublished/contracts";
import { type RouteCaller, RouteRefusal, runRoute } from "@unpublished/routes";
import { foundIn, routerFor } from "./support/routed-app.ts";

const collections = ["project"];
const none = async () => assert.fail();
const records: ReadCollection = { get: none, find: none, findOne: none, exists: async () => true };
const member = (changed: Partial<RouteCaller> = {}): RouteCaller => ({
  mayOnlyRead: false,
  roles: async () => ["accountant"],
  data: (() => records) as unknown as RouteCaller["data"],
  ...changed,
});

function run(definition: RouteDefinition, [method = "", address = ""]: readonly string[], caller?: RouteCaller) {
  const found = foundIn(routerFor(definition), method, address);
  return runRoute(found, { collections, ...(caller && { caller }) });
}
const refusedWith = (code: string) => (error: unknown) => error instanceof RouteRefusal && error.failure.code === code;

test("the smallest route answers with a text", async () => {
  const hello = route("GET /hello/:name", { from: "anyone", handle: ({ params }) => `Hello ${params.name}` });
  assert.deepEqual(await run(hello, ["GET", "/hello/Ana"]), {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body: "Hello Ana",
  });
});

test("each part of the address is checked and has its type, and a refusal never shows what was sent", async () => {
  const typed = route("GET /p/:project/:page/:all", {
    params: { project: id("project"), page: integer({ min: 1 }), all: boolean() },
    handle: ({ params }) => params,
  });
  const uuid = "019b0000-0000-7000-8000-0000000000a1";
  const { body = "" } = await run(typed, ["GET", `/p/${uuid}/12/true`], member());
  assert.deepEqual(JSON.parse(body), { project: uuid, page: 12, all: true });
  await assert.rejects(run(typed, ["GET", "/p/secret/012/yes"], member()), (error) => {
    assert.ok(error instanceof RouteRefusal);
    const { code, message, faults = [] } = error.failure;
    assert.deepEqual([code, message], ["input.invalid", "This address has a wrong part: project, page, all."]);
    assert.deepEqual(
      faults.map(({ field }) => field),
      ["project", "page", "all"],
    );
    assert.doesNotMatch(JSON.stringify(error.failure), /secret|012|yes/);
    return true;
  });
});

test("no code runs for a caller without the right to the route", async () => {
  const handle = () => assert.fail("the code of the route ran");
  const refund = route("POST /refund", { roles: ["owner", "accountant"], handle });
  await assert.rejects(run(refund, ["POST", "/refund"]), refusedWith("auth.required"));
  await assert.rejects(
    run(refund, ["POST", "/refund"], member({ roles: async () => ["guest"] })),
    refusedWith("access.denied"),
  );
  await assert.rejects(
    run(refund, ["POST", "/refund"], member({ mayOnlyRead: true })),
    refusedWith("auth.missing_scope"),
  );
  const paid = route("POST /pay", { roles: ["owner", "accountant"], handle: () => "paid" });
  assert.equal((await run(paid, ["POST", "/pay"], member())).body, "paid");
  const list = route("QUERY /list", { roles: ["accountant"], handle: () => "list" });
  assert.equal((await run(list, ["QUERY", "/list"], member({ mayOnlyRead: true }))).body, "list");
});

test("a route has nothing that changes a record, and an unknown collection is named", async () => {
  const names = route("GET /names", { handle: ({ data }) => Object.keys(data.project ?? {}) });
  assert.equal((await run(names, ["GET", "/names"], member())).body, '["get","find","findOne","exists"]');
  const wrong = route("GET /wrong", { handle: ({ data }) => data.projekt });
  await assert.rejects(run(wrong, ["GET", "/wrong"], member()), {
    name: "TypeError",
    message: 'There is no collection "projekt". These are the collections: "project".',
  });
});

test("an open route reads no records, also if a member calls it", async () => {
  const open = route("GET /open", {
    from: "anyone",
    handle: ({ data }) => (data as { project: ReadCollection }).project.exists({ id: "1" }),
  });
  await assert.rejects(run(open, ["GET", "/open"], member()), (error) => {
    assert.ok(error instanceof RouteRefusal && error.isFaultOfRoute);
    return error.failure.code === "access.denied";
  });
});

test("what cannot be sent fails, and nothing is a 204", async () => {
  const circle: Record<string, unknown> = {};
  circle.self = circle;
  for (const value of [circle, 1n, () => 1, Symbol("x"), new Response("x")]) {
    await assert.rejects(run(route("GET /x", { handle: () => value }), ["GET", "/x"], member()), TypeError);
  }
  assert.deepEqual(await run(route("GET /x", { handle: () => {} }), ["GET", "/x"], member()), {
    status: 204,
    headers: {},
  });
  assert.equal((await run(route("GET /x", { handle: () => null }), ["GET", "/x"], member())).body, "null");
});
