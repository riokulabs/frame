import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  type AroundDefinition,
  around,
  noServices,
  type RouteDefinition,
  refuse,
  reply,
  route,
} from "@unpublished/contracts";
import {
  aroundKind,
  type KnownRule,
  type RouteCaller,
  RouteRefusal,
  type RuledRun,
  runWithRules,
} from "@unpublished/routes";
import { app, foundIn, routerFor } from "../support/routed-app.ts";

const none = async () => assert.fail();
const accountant: RouteCaller = {
  mayOnlyRead: false,
  roles: async () => ["accountant"],
  visitor: async () => ({ id: "1", name: "Ada" }),
  data: (() => ({ get: none, find: none, findOne: none, exists: none, count: none })) as unknown as RouteCaller["data"],
  changes: { refusalFor: none, run: none, isRepeatable: false, check: none },
};
const statuses: Readonly<Record<string, number>> = { "access.denied": 403 };

/** The rules stand in one file, in this order. `address` has the method in front. */
async function ask(
  rules: readonly AroundDefinition[],
  definition: RouteDefinition,
  address = definition.name,
  caller = accountant,
  life = { isOver: false },
) {
  const entries = rules.map((rule) => ({
    kind: "around",
    name: rule.name,
    owner: "app",
    file: "routes/around.ts",
    definition: rule,
  }));
  assert.deepEqual(aroundKind.check(entries, { ...app, edges: [] }), []);
  const [method = "", path = ""] = address.split(" ");
  const found = foundIn(routerFor(definition), method, path);
  const errors: unknown[] = [];
  const ignored: KnownRule[] = [];
  const run: RuledRun = {
    request: { query: [], hasBody: async () => false, json: none },
    life: Object.assign(life, { askedLate: none }),
    collections: [],
    services: noServices,
    rules: aroundKind.prepare(entries, app).around(found.route),
    ...(!found.route.isOpen && { caller, workspace: "w1" }),
    now: "2026-12-25T09:00:00.000Z",
    statusOf: (code) => statuses[code] ?? 500,
    failed(error) {
      errors.push(error);
      return { code: error instanceof Error && "code" in error ? String(error.code) : "system.unexpected" };
    },
    keepingIgnored: (rule) => ignored.push(rule),
  };
  return { outcome: await runWithRules(found, run), errors, ignored: ignored.length };
}
const open = (handle: () => unknown = () => "route") => route("GET /a/:part", { from: "anyone", handle });

test("rules run from the outside in, and the first one sees and marks the refusal of a later one", async () => {
  const log: unknown[] = [];
  const outer = around("*", async ({ params, data, who, workspace, now, route: called }, next) => {
    log.push([params, typeof data, who, workspace, now, called]);
    const { status, code, headers } = await next();
    log.push([status, code]);
    headers["X-Seen"] = "yes";
  });
  const inner = around("/a/:one", { roles: ["owner"] }, () => log.push("never"));
  const definition = route("GET /a/:part", { handle: () => log.push("never") });
  const { outcome } = await ask([outer, inner], definition, "GET /a/secret");
  assert.deepEqual([outcome.failure, outcome.headers], [{ code: "access.denied" }, { "x-seen": "yes" }]);
  const called = { method: "GET", address: "/a/:part" };
  assert.deepEqual(log, [
    [{}, "object", { id: "1", name: "Ada" }, "w1", "2026-12-25T09:00:00.000Z", called],
    [403, "access.denied"],
  ]);
  // Its own part of the address, and on an open route no records.
  const ofPart = around("/a/:one", ({ params, data, who }) => ({ params, hasData: data !== undefined, who }));
  const heard = await ask([ofPart], open(), "GET /a/x");
  assert.equal("body" in heard.outcome && heard.outcome.body, '{"params":{"one":"x"},"hasData":false}');
});

test("what a rule returns takes the place of the answer, and nothing passes it on", async () => {
  let runs = 0;
  const counted = open(() => {
    runs += 1;
    return { sum: 2 };
  });
  const bodyWith = async (...rules: AroundDefinition[]) => {
    const { outcome } = await ask(rules, counted);
    return "body" in outcome ? outcome.body : outcome.failure;
  };
  assert.equal(await bodyWith(around("*", () => "instead")), "instead");
  assert.equal(runs, 0);
  assert.equal(await bodyWith(around("*", (_, next) => next())), '{"sum":2}');
  const noJson = open(() => reply("no JSON", { headers: { "content-type": "application/json" } }));
  const passedOn = await ask([around("*", async (_, next) => void (await next()))], noJson);
  assert.equal("body" in passedOn.outcome && passedOn.outcome.body, "no JSON");
  assert.equal(await bodyWith(around("*", (_, next) => void next())), '{"sum":2}');
  assert.equal(await bodyWith(around("*", async (_, next) => ({ was: (await next()).value }))), '{"was":{"sum":2}}');
  const pieces = new Response("in pieces").body;
  const { outcome } = await ask(
    [around("*", async (_, next) => void (await next()))],
    open(() => new Response(pieces)),
  );
  assert.equal("body" in outcome && outcome.body, pieces);
});

test("a rule that forgets next, calls it twice or fails after it: the caller hears what may have happened", async () => {
  let runs = 0;
  const handle = () => {
    runs += 1;
  };
  const reads = route("GET /a", { handle });
  const mayChange = route("POST /a", { roles: ["accountant"], handle });
  const denied = route("POST /a", { roles: ["owner"], handle });
  const twice = around("*", async (_, next) => {
    await next();
    const second = next(); // It gives a promise that is rejected, and throws nothing by itself.
    await second;
  });
  const fails = around("*", async (_, next) => {
    await next();
    throw new Error("late");
  });
  const cases: readonly (readonly [AroundDefinition, RouteDefinition, string, number])[] = [
    [around("*", () => {}), mayChange, "system.unexpected", 0],
    [around("*", () => assert.fail("early")), mayChange, "ERR_ASSERTION", 0],
    [twice, mayChange, "system.outcome_unknown", 1],
    [fails, mayChange, "system.outcome_unknown", 1],
    [fails, reads, "system.unexpected", 1],
    [fails, denied, "system.unexpected", 0],
  ];
  for (const [index, [rule, definition, code, times]] of cases.entries()) {
    runs = 0;
    const { outcome, errors } = await ask([rule], definition);
    assert.deepEqual([outcome.failure?.code, runs, errors.length > 0], [code, times, true], `case ${index}`);
  }
});

test("a rule that forgets to wait for its own check never lets the route run after the caller has heard of a failure", async () => {
  const check = Promise.withResolvers<void>();
  let late: Promise<unknown> | undefined;
  const forgets = around("*", (_, next) => {
    // As from a timer: what is thrown there is caught by nobody, and would end the whole app.
    late = check.promise.then(() => {
      const [first, second] = [next(), next()];
      return Promise.allSettled([first, second]);
    });
  });
  const definition = route("POST /a", { roles: ["accountant"], handle: () => assert.fail("The route ran.") });
  const { outcome } = await ask([forgets], definition);
  assert.equal(outcome.failure?.code, "system.unexpected");
  check.resolve();
  const error = new TypeError(
    "A rule called next after it had ended, so the route did not run. Write await before next().",
  );
  assert.deepEqual(await late, [
    { status: "rejected", reason: error },
    { status: "rejected", reason: error },
  ]);
});

test("the route never starts for somebody who is gone, or was already told that it took too long", async () => {
  let runs = 0;
  const life = { isOver: false };
  const slow = async () => {
    await setImmediate();
    life.isOver = true;
    return ["accountant"];
  };
  const withCode = around("*", async (_, next) => {
    await slow();
    await next();
  });
  const definition = route("POST /a", {
    roles: ["accountant"],
    handle: () => {
      runs += 1;
    },
  });
  for (const rule of [withCode, around("*", { roles: ["accountant"] })]) {
    life.isOver = false;
    void ask([rule], definition, "POST /a", { ...accountant, roles: slow }, life);
    for (let turn = 0; turn < 10; turn += 1) {
      await setImmediate();
    }
    assert.deepEqual([life.isOver, runs], [true, 0]);
  }
});

test("a rule refuses with its own sentence before the route has run, and not after it", async () => {
  const definition = route("POST /a", { roles: ["accountant"], handle: () => "saved" });
  const before = await ask([around("*", () => refuse("Come back at nine."))], definition);
  assert.ok(before.errors[0] instanceof RouteRefusal);
  assert.deepEqual(before.errors[0].failure, { code: "action.refused", message: "Come back at nine." });
  const late = around("*", async (_, next) => {
    await next();
    refuse("Come back at nine.");
  });
  assert.equal((await ask([late], definition)).outcome.failure?.code, "system.outcome_unknown");
});

test("a rule cannot say no after the route may have changed something, unless the route has said no itself", async () => {
  const closed = around("*", async (_, next) => {
    await next();
    return reply("Closed", { status: 409 });
  });
  const posting = (handle: () => unknown) => route("POST /a", { roles: ["accountant"], handle });
  const saidBy = async (rules: AroundDefinition[], definition: RouteDefinition) => {
    const { outcome, errors } = await ask(rules, definition);
    return [outcome.failure?.code ?? ("status" in outcome && outcome.status), errors.length];
  };
  const unknown = "system.outcome_unknown";
  assert.deepEqual(
    await saidBy(
      [closed],
      posting(() => "saved"),
    ),
    [unknown, 1],
  );
  // Also not after an inner rule has failed there.
  assert.deepEqual(
    await saidBy(
      [closed, closed],
      posting(() => "saved"),
    ),
    [unknown, 2],
  );
  assert.deepEqual(
    await saidBy(
      [closed],
      posting(() => reply("no", { status: 422 })),
    ),
    [409, 0],
  );
  assert.deepEqual(await saidBy([closed], open()), [409, 0]);
});

test("(S) at a repeat the route does not run, and still no rule can say that nothing has changed", async () => {
  const definition = route("POST /a/:part", { writes: ["project"], action: "project.pay", handle: none });
  const answer = JSON.stringify({ status: 200, headers: {}, body: "paid" });
  const kept = { ok: true, output: { answer }, hidden: false, repeated: true } as const;
  const refusal = (code: string) => ({ ok: false, code, message: "" }) as const;
  for (const ended of [kept, refusal("request.in_progress"), refusal("request.replay_unavailable")]) {
    const changes = { ...accountant.changes, refusalFor: async () => undefined, run: async () => ended };
    for (const after of [() => reply("no", { status: 403 }), () => refuse("Too late.")]) {
      const rule = around("*", async (_, next) => {
        await next();
        return after();
      });
      const { outcome } = await ask([rule], definition, "POST /a/x", { ...accountant, changes });
      assert.deepEqual(outcome.failure, { code: "system.outcome_unknown" });
    }
  }
});

test("no rule runs for a token that may only read, where the route may change something", async () => {
  const caller = { ...accountant, mayOnlyRead: true };
  const definition = route("POST /a", { roles: ["accountant"], handle: () => assert.fail("The route ran.") });
  const { outcome } = await ask([around("*", () => "the rule ran")], definition, "POST /a", caller);
  assert.equal(outcome.failure?.code, "auth.missing_scope");
});

test("an answer that a rule makes into a page cannot run scripts either", async () => {
  const page = around("*", async (_, next) => {
    const { headers } = await next();
    headers["Content-Type"] = "text/html";
    delete headers["content-security-policy"];
  });
  const { outcome } = await ask([page], open());
  const policy = "script-src 'none'; object-src 'none'; base-uri 'none'";
  assert.deepEqual(outcome.headers, { "content-type": "text/html", "content-security-policy": policy });
});

test("how long an answer may be kept is said by a rule only for open routes that do not ask who is there", async () => {
  const keep = around("*", async (_, next) => {
    (await next()).headers["Cache-Control"] = "public";
  });
  const kept = { "CDN-Cache-Control": "public", Expires: "0", "Edge-Control": "x", "X-Accel-Expires": "9" };
  const instead = around("*", () => reply("x", { headers: kept }));
  const own = () => reply("x", { headers: { "cache-control": "private" } });
  const keptWith = async (rule: AroundDefinition, definition: RouteDefinition) => {
    const { outcome, ignored } = await ask([rule], definition);
    const names = Object.keys(outcome.headers ?? {}).filter((name) => name !== "content-type");
    return [names, outcome.headers?.["cache-control"], ignored];
  };
  assert.deepEqual(await keptWith(keep, open()), [["cache-control"], "public", 0]);
  assert.deepEqual(await keptWith(keep, route("GET /a", { handle: own })), [["cache-control"], "private", 1]);
  assert.deepEqual(await keptWith(instead, route("GET /a", { handle: own })), [[], undefined, 1]);
  const asks = route("GET /a", { from: "anyone", who: "optional", handle: own });
  assert.deepEqual(await keptWith(keep, asks), [["cache-control"], "private, no-store", 1]);
});
