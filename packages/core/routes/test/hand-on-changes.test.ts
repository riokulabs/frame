// A route that answers with the changes of a collection, and every place where it cannot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { load, noServices, type RouteDefinition, route } from "@unpublished/contracts";
import { type RouteCaller, type RouteRefusal, runRoute, type ToListen } from "@unpublished/routes";
import { foundIn, routerFor } from "./support/routed-app.ts";

const none = async () => assert.fail();
const reading = { find: none, each: () => assert.fail(), findOne: none, exists: none, count: none, sum: none };
const data = (() => ({ ...reading, history: none, get: async () => ({ id: "1" }) })) as unknown as RouteCaller["data"];
const callerWith = (...roles: string[]): RouteCaller => ({
  mayOnlyRead: false,
  roles: async () => roles,
  visitor: none,
  data,
  heldTo: () => assert.fail(),
  changes: { refusalFor: none, run: none, savedFor: none, isRepeatable: false, check: () => {} },
});

/** What it wants to listen to. */
async function asked(definition: RouteDefinition, noDatabase = false) {
  let given: ToListen | undefined;
  const [method = "", path = ""] = definition.name.replace(":project", "1").split(" ");
  const answer = await runRoute(foundIn(routerFor(definition), method, path), {
    request: {
      query: [],
      header: () => undefined,
      bytes: none,
      hasBody: async () => false,
      json: none,
      beginOutside() {},
      links: { before: "", linkTo: (at) => at },
    },
    life: { isOver: false, askedLate: none, heldForGood() {} },
    collections: ["project", "core.member"],
    services: noServices,
    asRole: none,
    ...(!definition.name.includes("open") && { caller: callerWith("owner") }),
    ...(!noDatabase && {
      async listen(those) {
        given = those;
        return { status: 200, headers: {}, body: "stream" };
      },
    }),
  });
  return { answer, given: given ?? assert.fail("Nobody listens.") };
}
type Handle = (input: { readonly data: Record<string, { changes(...given: unknown[]): unknown }> }) => unknown;
const live = (handle: Handle, more: object = {}, name = "GET /live") =>
  route(name as "GET /live", { ...more, handle: handle as never });

test("a route hands on the changes of a collection, all of them or those that fit", async () => {
  const every = await asked(live(({ data: { project } }) => project?.changes()));
  assert.deepEqual([every.given.collection, "where" in every.given, every.answer.body], ["project", false, "stream"]);
  const some = await asked(live(async ({ data: { project } }) => project?.changes({ where: { name: "a" } })));
  assert.deepEqual([some.given.collection, some.given.where], ["project", { name: "a" }]);
});

test("(S) each look asks for the roles of the route anew", async () => {
  const { given } = await asked(live(({ data: { project } }) => project?.changes(), { roles: ["owner"] }));
  const now = (...roles: string[]) => given.mayStillAsk({ caller: callerWith(...roles), asRole: none });
  await now("owner");
  await assert.rejects(now("accountant"), ({ failure }: RouteRefusal) => failure.code === "access.denied");
});

test("where nobody can listen, changes is a mistake of the code, and never an answer without changes", async () => {
  const listens: Handle = ({ data: { project } }) => project?.changes();
  const wrong: Readonly<Record<string, RouteDefinition>> = {
    "a key that it does not have": live(({ data: { project } }) => project?.changes({ filter: {} })),
    "a filter that was forgotten": live(({ data: { project } }) => project?.changes({ where: undefined })),
    "no object": live(({ data: { project } }) => project?.changes(undefined)),
    "a part of another answer": live(({ data: { project } }) => ({ live: project?.changes() })),
    members: live(({ data: every }) => every["core.member"]?.changes()),
    "a load": live(() => 1, { load: [load("project", { get: listens as never })] }),
    "a route for anyone": live(listens, { from: "anyone" }, "GET /open"),
  };
  for (const [what, definition] of Object.entries(wrong)) {
    await assert.rejects(asked(definition), TypeError, what);
  }
  await assert.rejects(asked(live(listens), true), ({ failure }: RouteRefusal) => failure.code === "data.not_found");
});
