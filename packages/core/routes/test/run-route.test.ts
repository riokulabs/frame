import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { boolean, id, integer, type ReadCollection, type RouteDefinition, route } from "@unpublished/contracts";
import { type RequestLife, type RouteCaller, RouteRefusal, runRoute } from "@unpublished/routes";
import { foundIn, routerFor } from "./support/routed-app.ts";

const collections = ["project"];
const none = async () => assert.fail();
const records: ReadCollection = { get: none, find: none, findOne: none, exists: async () => true, count: none };
const member = (changed: Partial<RouteCaller> = {}): RouteCaller => ({
  mayOnlyRead: false,
  roles: async () => ["accountant"],
  data: (() => records) as unknown as RouteCaller["data"],
  ...changed,
});

const running: RequestLife = { isOver: false, askedLate: none };

function run(
  definition: RouteDefinition,
  [method = "", address = ""]: readonly string[],
  caller?: RouteCaller,
  life = running,
) {
  const found = foundIn(routerFor(definition), method, address);
  return runRoute(found, { life, collections, ...(caller && { caller }) });
}
const refusedWith = (code: string) => (error: unknown) => error instanceof RouteRefusal && error.failure.code === code;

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
  // The right comes first: whoever has none does not hear either that a part of the address is wrong.
  const page = route("GET /pages/:page", { roles: ["owner"], params: { page: integer() }, handle });
  await assert.rejects(run(page, ["GET", "/pages/x"]), refusedWith("auth.required"));
  await assert.rejects(run(page, ["GET", "/pages/x"], member()), refusedWith("access.denied"));
  const paid = route("POST /pay", { roles: ["owner", "accountant"], handle: () => "paid" });
  assert.equal((await run(paid, ["POST", "/pay"], member())).body, "paid");
  const list = route("QUERY /list", { roles: ["accountant"], handle: () => "list" });
  assert.equal((await run(list, ["QUERY", "/list"], member({ mayOnlyRead: true }))).body, "list");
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

test("(S) the code of a route gets only what reads, and cannot lock a record", async () => {
  const asked: unknown[] = [];
  const whole = {
    ...records,
    get: async (_: string, options: unknown) => void asked.push(options),
    create: none,
    update: none,
    delete: none,
  };
  const reading = route("GET /reading", {
    async handle({ data }) {
      const project = (data as unknown as { project: { get(id: string, options: object): unknown } }).project;
      await project.get("1", { select: ["name"], lock: true });
      return Object.keys(project).sort();
    },
  });
  const caller = member({ data: (() => whole) as unknown as RouteCaller["data"] });
  assert.equal((await run(reading, ["GET", "/reading"], caller)).body, '["count","exists","find","findOne","get"]');
  assert.deepEqual(asked, [{ select: ["name"] }]);
});

/** The errors that would end an app. */
function uncaughtIn(t: TestContext): readonly unknown[] {
  const uncaught: unknown[] = [];
  const note = (error: unknown) => uncaught.push(error);
  process.on("unhandledRejection", note);
  t.after(() => process.off("unhandledRejection", note));
  return uncaught;
}

test("(S) a question that nobody waits for cannot end the app when it is refused", async (t) => {
  const uncaught = uncaughtIn(t);
  const refuse = async () => Promise.reject(new Error("There is no such record."));
  const hidden = { get: refuse, find: refuse, findOne: refuse, exists: refuse };
  const code = {
    handle({ data }: { data: unknown }) {
      const { project } = data as { project: ReadCollection };
      return [project.get("1"), project.find({}), project.findOne({}), project.exists({})].length;
    },
  };
  const caller = member({ data: (() => hidden) as unknown as RouteCaller["data"] });
  assert.equal((await run(route("GET /members", code), ["GET", "/members"], caller)).body, "4");
  assert.equal((await run(route("GET /open", { from: "anyone", ...code }), ["GET", "/open"])).body, "4");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(uncaught, []);
});

test("(S) after the end of its request, a route hears nothing more, also through a function of its own", async (t) => {
  const uncaught = uncaughtIn(t);
  const late: string[] = [];
  const life = { isOver: false, askedLate: () => void late.push("late") };
  const open = Promise.withResolvers<boolean>();
  const heard: string[] = [];
  const definition = route("GET /members", {
    handle({ data }) {
      const { project } = data as unknown as { project: ReadCollection };
      const ask = async () => heard.push(String(await project.exists({})));
      void ask(); // It is still open when the request ends.
      setImmediate(ask);
    },
  });
  const collection = { ...records, exists: () => open.promise };
  await run(
    definition,
    ["GET", "/members"],
    member({ data: (() => collection) as unknown as RouteCaller["data"] }),
    life,
  );
  life.isOver = true;
  open.reject(new Error("This request has ended."));
  await new Promise((resolve) => setTimeout(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([heard, uncaught, late], [[], [], ["late"]]);
});
