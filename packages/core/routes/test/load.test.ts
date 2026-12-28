// What a route loads before its own code: what stops the start, when it runs, and that nothing goes on after a refusal.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer, RouteFunction } from "@unpublished/actions";
import {
  type Load,
  load,
  noServices,
  type ReadCollection,
  type RouteDefinition,
  refuse,
  route,
  string,
} from "@unpublished/contracts";
import { type RouteCaller, routeKind, runRoute } from "@unpublished/routes";
import { app, entriesFor, foundIn, routerFor } from "./support/routed-app.ts";

const none = async () => assert.fail();
const project = load("project", { params: ["project"], get: ({ params }) => params.project });

test("a list with a wrong entry stops the start, and each problem names the route and its file", () => {
  const handle = () => "";
  const wrong: readonly [list: unknown, ...messages: string[]][] = [
    [[{ name: "project" }], "load[0] is nothing that load gave."],
    [[project, project], "load[1] has the name project, which the code of the route has already."],
    ...["who", "data", "params", "query", "body", "use", "log", "measure", "run", "reply"].map(
      (name): [unknown, string] => [
        [load(name, { get: handle })],
        `load[0] has the name ${name}, which the code of the route has already.`,
      ],
    ),
    [[load("two words", { get: handle })], "load[0].name is no name for a value."],
    [[load("line", { params: ["line"], get: handle })], "load[0] needs line, which is no part of the address."],
    [project, "load has a wrong form."],
  ];
  for (const [list, ...messages] of wrong) {
    const definition = route("GET /projects/:project", { load: list as readonly Load<string, never>[], handle });
    const problems = routeKind.check(entriesFor(definition), app);
    assert.deepEqual(
      problems.map(({ message }) => message),
      messages,
    );
    assert.match(String(problems[0]?.where), /^routes\/a\.ts: GET \/projects\/:project/u);
  }
  assert.deepEqual(routeKind.check(entriesFor(route("GET /projects/:project", { load: [project], handle })), app), []);
});

/** `notes` gives what stands in the record of each try. */
function run(definition: RouteDefinition, address: string, notes: readonly string[] = ["a"]) {
  const steps: string[] = [];
  const collection = (note: string): ReadCollection => ({
    find: none,
    page: none,
    each: () => assert.fail(),
    findOne: none,
    exists: none,
    count: none,
    sum: none,
    history: none,
    get: async () => ({ id: "1", version: 1, note }),
  });
  const change = async (_: string, input: object, code: RouteFunction): Promise<ActionAnswer> => {
    let last: ActionAnswer | undefined;
    for (const note of notes) {
      const ctx = { data: { project: { ...collection(note), create: none, update: none } }, use: none };
      last = (await code(ctx as unknown as Parameters<RouteFunction>[0], { ...input })) as ActionAnswer;
    }
    return last ?? assert.fail();
  };
  const caller: RouteCaller = {
    mayOnlyRead: false,
    roles: async () => ["accountant"],
    visitor: none,
    data: (() => collection("a")) as unknown as RouteCaller["data"],
    heldTo: () => assert.fail(),
    changes: { refusalFor: async () => undefined, run: change, savedFor: none, isRepeatable: false, check: () => {} },
  };
  const given: Parameters<typeof runRoute>[1] = {
    hasRight: () => none,
    request: {
      query: [],
      header: () => undefined,
      bytes: none,
      hasBody: async () => false,
      json: none,
      beginOutside: () => steps.push("outside"),
      links: { before: "", linkTo: (path) => `https://app.example.com${path}` },
    },
    life: { isOver: false, isAnswered: false, askedLate: none, heldForGood: () => {} },
    collections: ["project"],
    services: noServices,
    asRole: none,
    caller,
  };
  const [method = "", path = ""] = address.split(" ");
  return { steps, answer: runRoute(foundIn(routerFor(definition), method, path), given) };
}

test("a load runs after the checks and before the code, anew for each try, and nothing follows a refusal", async () => {
  const seen: string[] = [];
  const note = (name: string, value: () => unknown) =>
    load(name, {
      get() {
        seen.push(name);
        return value();
      },
    });
  const pay = (...list: Load<string, never>[]) =>
    route("POST /pay/:how", {
      roles: ["accountant"],
      load: list,
      params: { how: string({ max: 4 }) },
      handle(input) {
        seen.push("code");
        const { first, second } = input as unknown as Record<string, unknown>;
        return [first, second === undefined];
      },
    });
  const good = run(
    pay(
      note("first", async () => 1),
      note("second", () => undefined),
    ),
    "POST /pay/card",
  );
  assert.equal((await good.answer).body, "[1,true]");
  assert.deepEqual([seen.splice(0), good.steps], [["first", "second", "code"], ["outside"]]);

  const no = pay(
    note("first", () => refuse("Not today.")),
    note("second", () => 2),
  );
  await assert.rejects(run(no, "POST /pay/card").answer, {
    failure: { code: "action.refused", message: "Not today." },
  });
  assert.deepEqual(seen.splice(0), ["first"]);
  const early = run(no, "POST /pay/invoice"); // Longer than the address allows.
  await assert.rejects(early.answer);
  assert.deepEqual([seen, early.steps], [[], []]);

  // In a route that changes something, each try loads anew. A lock is refused, and not left out without a word.
  const get = (options?: object) =>
    load("project", { params: ["project"], get: ({ params, data }) => data["project"]?.get(params.project, options) });
  const change = (one: ReturnType<typeof get>) =>
    route("POST /projects/:project", {
      writes: ["project"],
      action: "project.pay",
      load: [one],
      handle: ({ project }) => [project?.["note"]],
    });
  assert.equal((await run(change(get()), "POST /projects/1", ["a", "b"]).answer).body, '["b"]');
  await assert.rejects(run(change(get({ lock: true })), "POST /projects/1").answer, /can lock a record/u);
  const reading = route("GET /projects/:project", { load: [get({ lock: true })], handle: () => "" });
  await assert.rejects(run(reading, "GET /projects/1").answer, /can lock a record/u);
});
