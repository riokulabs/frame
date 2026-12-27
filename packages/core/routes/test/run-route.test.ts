import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ActionAnswer } from "@unpublished/actions";
import {
  type ActionContext,
  boolean,
  id,
  integer,
  noServices,
  type ReadCollection,
  type RouteDefinition,
  refuse,
  reply,
  route,
  type StandardSchema,
  string,
} from "@unpublished/contracts";
import { type ReceivedByRoute, type RequestLife, type RouteCaller, RouteRefusal, runRoute } from "@unpublished/routes";
import { foundIn, routerFor } from "./support/routed-app.ts";

const collections = ["project"];
const none = async () => assert.fail();
const records: ReadCollection = {
  get: none,
  find: none,
  each: () => assert.fail(),
  findOne: none,
  exists: async () => true,
  count: none,
  sum: none,
  history: none,
};
const member = (changed: Partial<RouteCaller> = {}): RouteCaller => ({
  mayOnlyRead: false,
  roles: async () => ["accountant"],
  visitor: async () => ({ id: "1", name: "Ada" }),
  data: (() => records) as unknown as RouteCaller["data"],
  heldTo: () => assert.fail(),
  changes: { refusalFor: none, run: none, savedFor: none, isRepeatable: false, check: () => {} },
  ...changed,
});

const nothingSent: ReceivedByRoute = {
  query: [],
  beginOutside: () => {},
  header: () => undefined,
  bytes: none,
  hasBody: async () => false,
  json: none,
  links: { before: "", linkTo: (path) => `https://app.example.com${path}` },
};
const bodyOf = (value: unknown): ReceivedByRoute => ({
  ...nothingSent,
  hasBody: async () => true,
  json: async () => ({ value }),
});
const running: RequestLife = { isOver: false, heldForGood: () => {}, askedLate: none };

function run(
  definition: RouteDefinition,
  [method = "", address = ""]: readonly string[],
  caller?: RouteCaller,
  request = nothingSent,
  life = running,
) {
  const found = foundIn(routerFor(definition), method, address);
  return runRoute(found, { request, life, collections, services: noServices, asRole: none, ...(caller && { caller }) });
}
const refusedWith = (code: string) => (error: unknown) => error instanceof RouteRefusal && error.failure.code === code;

test("each part of the address is checked and has its type, and a refusal never shows what was sent", async () => {
  const typed = route("GET /p/:project/:page/:all", {
    params: { project: id("project"), page: integer({ min: 1 }), all: boolean() },
    handle: ({ params }) => params,
  });
  const uuid = "019b0000-0000-7000-8000-0000000000a1";
  const { body = "" } = await run(typed, ["GET", `/p/${uuid}/12/true`], member());
  assert.deepEqual(JSON.parse(String(body)), { project: uuid, page: 12, all: true });
  await assert.rejects(run(typed, ["GET", "/p/secret/012/yes"], member()), (error) => {
    assert.ok(error instanceof RouteRefusal);
    const { code, message, faults = [] } = error.failure;
    assert.deepEqual([code, message], ["input.invalid", "A part of this address is wrong."]);
    assert.deepEqual(
      faults.map(({ field }) => field),
      ["project", "page", "all"],
    );
    assert.doesNotMatch(JSON.stringify(error.failure), /secret|012|yes/);
    return true;
  });
});

test("no code of a route begins once its request is over, such as after a body that took too long", async () => {
  const life = { isOver: false, heldForGood: () => {}, askedLate: none };
  const handle = () => assert.fail("the code of the route ran");
  const pay = route("POST /pay", { roles: ["accountant"], body: { amount: integer() }, handle });
  const json = async () => {
    life.isOver = true;
    return { value: { amount: 5 } };
  };
  let hasEnded = false;
  void run(pay, ["POST", "/pay"], member(), { ...bodyOf(undefined), json }, life).finally(() => {
    hasEnded = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([life.isOver, hasEnded], [true, false]);
});

test("no code runs for a caller without the right to the route", async () => {
  const handle = () => assert.fail("the code of the route ran");
  const refund = route("POST /refund", { roles: ["core.owner", "accountant"], handle });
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
  const page = route("GET /pages/:page", { roles: ["core.owner"], params: { page: integer() }, handle });
  await assert.rejects(run(page, ["GET", "/pages/x"]), refusedWith("auth.required"));
  await assert.rejects(run(page, ["GET", "/pages/x"], member()), refusedWith("access.denied"));
  const paid = route("POST /pay", { roles: ["core.owner", "accountant"], handle: () => "paid" });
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

/** The refusal of what was sent: each field with what is expected there, and the whole text for a look at what is in it. */
async function faultsOf(answer: Promise<unknown>) {
  const refusal = await answer.then(
    () => assert.fail("nothing was refused"),
    (error: unknown) => error,
  );
  assert.ok(refusal instanceof RouteRefusal, String(refusal));
  assert.equal(refusal.failure.code, "input.invalid");
  assert.doesNotMatch(JSON.stringify(refusal.failure), /secret/);
  return (refusal.failure.faults ?? []).map(({ field, expected }) => `${field}: ${expected}`);
}

test("what stands behind the ? has its type, and each value that is wrong, missing, unknown or there twice is refused", async () => {
  const query = { q: string({ required: true, max: 6 }), page: integer({ min: 1, default: 1 }), all: boolean() };
  const list = (address: string, more: object = {}) => {
    const definition = route("GET /list", { query, ...more, handle: (input) => input.query });
    const sent = [...new URLSearchParams(address)];
    return run(definition, ["GET", "/list"], member(), { ...nothingSent, query: sent });
  };
  assert.deepEqual(JSON.parse(String((await list("q=12&all=false")).body)), { q: "12", page: 1, all: false });
  assert.deepEqual(await faultsOf(list("page=secret&all=1&secre=x")), [
    "q: a value",
    "page: a whole number from 1",
    "all: true or false",
    "secre: no field with this name",
  ]);
  assert.deepEqual(await faultsOf(list("q=a&q=secret")), ["q: this only once"]);
  assert.equal((await list("q=a&utm=x&utm=y", { otherQuery: "ignore" })).status, 200);
  assert.deepEqual(await faultsOf(list("q=secret", { query: undefined })), ["q: no field with this name"]);
});

test("a body is checked before the code of the route runs, and one that nobody asked for is refused", async () => {
  const at = ["POST", "/notes"];
  const add = route("POST /notes", {
    roles: ["core.owner"],
    body: { note: string({ max: 6 }) },
    handle: ({ body }) => body,
  });
  const owner = member({ roles: async () => ["core.owner"] });
  assert.equal((await run(add, at, owner, bodyOf({ note: "short" }))).body, '{"note":"short"}');
  assert.deepEqual(await faultsOf(run(add, at, owner, bodyOf({ note: "secret text", id: 1 }))), [
    "note: a text of at most 6 characters",
    "id: no field with this name",
  ]);
  // Whoever may not call the route does not hear which fields it has, and nobody reads the body for them.
  const wrong: ReceivedByRoute = { ...nothingSent, query: [["x", "1"]], hasBody: none };
  await assert.rejects(run(add, at, member(), wrong), refusedWith("access.denied"));
  assert.deepEqual(await faultsOf(run(add, at, owner, bodyOf(["secret"]))), [
    ": an object with the fields of this route",
  ]);
  const failure = { code: "request.too_large" } as const;
  const large = { ...bodyOf(undefined), json: async () => ({ failure }) };
  await assert.rejects(run(add, at, owner, large), refusedWith("request.too_large"));
  const handle = () => assert.fail("the code of the route ran");
  assert.deepEqual(
    await faultsOf(run(route("POST /notes", { roles: ["core.owner"], handle }), at, owner, bodyOf({}))),
    [],
  );
});

test("of many wrong values, 20 are named, and the refusal says that there are more", async () => {
  const issues = Array.from({ length: 21 }, (_, index) => ({ message: "", path: [index] }));
  const query = Array.from({ length: 21 }, (_, index) => [`${index}`, ""] as const);
  const schema: StandardSchema = { "~standard": { version: 1, vendor: "test", validate: () => ({ issues }) } };
  const count = ({ failure }: RouteRefusal) => failure.faults?.length === 20 && failure.more === true;
  for (const form of [{}, schema]) {
    const listed = route("GET /list", { query: form, handle: () => "" });
    await assert.rejects(run(listed, ["GET", "/list"], member(), { ...nothingSent, query }), count);
  }
});

test("a schema of another library may wait and change the value, and nothing of what it says is passed on", async () => {
  const schemaOf = (
    validate: StandardSchema<{ n: number }>["~standard"]["validate"],
  ): StandardSchema<{ n: number }> => ({
    "~standard": { version: 1, vendor: "test", validate },
  });
  const ask = (validate: Parameters<typeof schemaOf>[0]) => {
    const definition = route("QUERY /n", { query: schemaOf(validate), handle: ({ query }) => query.n + 1 });
    const query = [...new URLSearchParams("n=1&n=secret")];
    return run(definition, ["QUERY", "/n"], member(), { ...nothingSent, query });
  };
  const longer = await ask(async (value) => ({ value: { n: (value as { n: string[] }).n.length } }));
  assert.equal(longer.body, "3");
  const issues = [{ message: "secret is no number", path: ["n", { key: 1 }] }, { message: "secret" }];
  assert.deepEqual(await faultsOf(ask(() => ({ issues }))), ["n.1: another value", ": another value"]);
  const broken = ask(() => {
    throw new RangeError("broken");
  });
  await assert.rejects(broken, RangeError);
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
      await assert.rejects(async () => project.get("1", { lock: true }), /can lock a record/u);
      await project.get("1", { select: ["name"] });
      return Object.keys(project).sort();
    },
  });
  const caller = member({ data: (() => whole) as unknown as RouteCaller["data"] });
  assert.equal(
    (await run(reading, ["GET", "/reading"], caller)).body,
    '["changes","count","each","exists","find","findOne","get","history","sum"]',
  );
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
  const life = { isOver: false, heldForGood: () => {}, askedLate: () => void late.push("late") };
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
    nothingSent,
    life,
  );
  life.isOver = true;
  open.reject(new Error("This request has ended."));
  await new Promise((resolve) => setTimeout(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([heard, uncaught, late], [[], [], ["late"]]);
});

test("(S) a route that changes records reads the body only for whoever may do that, and answers only what was saved", async () => {
  const rename = route("POST /p/:project", {
    writes: ["project"],
    action: "project.rename",
    params: { project: id("project") },
    body: { name: string() },
    handle: ({ params, body }) => ({ ...params, ...body }),
  });
  const project = "019b0000-0000-7000-8000-0000000000a1";
  const at = ["POST", `/p/${project}`];
  const denied = { ok: false, code: "access.denied", message: "No" } as const;
  const wrong = { ...nothingSent, hasBody: none };
  const stranger = member({
    changes: { refusalFor: async () => denied, run: none, savedFor: none, isRepeatable: false, check: () => {} },
  });
  await assert.rejects(run(rename, at, stranger, wrong), refusedWith("access.denied"));
  let ended: ActionAnswer = { ok: true, output: {}, hidden: false, repeated: false };
  const changes: RouteCaller["changes"] = {
    refusalFor: async () => undefined,
    savedFor: none,
    isRepeatable: false,
    check: () => {},
    async run(action, input, change) {
      assert.deepEqual([action, input], ["project.rename", { project, name: "A" }]);
      assert.deepEqual(await change({} as ActionContext, { project, name: "A" }), { ok: true });
      return ended;
    },
  };
  const { body = "" } = await run(rename, at, member({ changes }), bodyOf({ name: "A" }));
  assert.deepEqual(JSON.parse(String(body)), { project, name: "A" });
  // Its code gave the same answer, but nobody knows whether the change was saved.
  ended = { ok: false, code: "system.outcome_unknown", message: "Look first" };
  await assert.rejects(run(rename, at, member({ changes }), bodyOf({ name: "A" })), refusedWith(ended.code));
});

test("(S) for a repeat, the answer of a route is kept as it was sent, but never one that sets a cookie", async () => {
  const kept: unknown[] = [];
  const changes: RouteCaller["changes"] = {
    refusalFor: async () => undefined,
    savedFor: none,
    isRepeatable: true,
    check: () => {},
    async run(_action, _input, change) {
      kept.push(await change({} as ActionContext, {}));
      return { ok: true, output: {}, hidden: false, repeated: false };
    },
  };
  for (const headers of [{ "x-note": "a" }, { "set-cookie": "s=marked" }]) {
    const enter = route("POST /enter", {
      writes: ["project"],
      action: "project.enter",
      handle: () => reply("in", { headers }),
    });
    await run(enter, ["POST", "/enter"], member({ changes }), nothingSent);
  }
  const [{ answer = "" }, withCookie] = kept as [{ answer?: string }, object];
  assert.deepEqual([JSON.parse(answer).body, JSON.parse(answer).headers["x-note"]], ["in", "a"]);
  assert.deepEqual(withCookie, { ok: true });
});

test("a route that only reads can refuse with a sentence of its own", async () => {
  const closed = route("GET /shop", { from: "anyone", handle: () => refuse("We open at nine.") });
  await assert.rejects(run(closed, ["GET", "/shop"]), (error) => {
    assert.ok(error instanceof RouteRefusal);
    assert.deepEqual(error.failure, { code: "action.refused", message: "We open at nine." });
    return !error.isFaultOfRoute;
  });
});
