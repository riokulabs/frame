// A request with a repeat key that finds a limit full. The keys and what is saved for them are made up here.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer } from "@unpublished/actions";
import { type AroundDefinition, around, integer, type RouteDefinition, refuse, route } from "@unpublished/contracts";
import { makeRequestCounts, type RouteCaller, RouteRefusal } from "@unpublished/routes";
import { accountant, ask } from "../support/ruled-route.ts";

const over = "limit.exceeded";
const answer = JSON.stringify({ status: 200, headers: { "content-type": "text/plain" }, body: "paid" });
const saved: ActionAnswer = { ok: true, output: { answer }, hidden: false, repeated: true };
const refusal = (code: string) => ({ ok: false, code, message: "" }) as const;
const pay = (more: { readonly limit?: "2 per day" } = {}) =>
  route("POST /pay/:amount", {
    writes: ["project"],
    action: "project.pay",
    params: { amount: integer() },
    ...more,
    handle: () => assert.fail("The route ran."),
  });

/** Everybody asks with one key. `questions` are those that reach the database. */
function payingApp(found: ActionAnswer | undefined, changed: Partial<RouteCaller["changes"]> = {}) {
  const counts = makeRequestCounts(() => 0);
  const questions: string[] = [];
  const asked =
    <Answer>(question: string, given: Answer) =>
    async () => {
      questions.push(question);
      return given;
    };
  const caller: RouteCaller = {
    ...accountant,
    changes: {
      refusalFor: asked("right", undefined),
      run: asked("run", saved),
      savedFor: asked("look", found),
      isRepeatable: true,
      check: () => {},
      ...changed,
    },
  };
  const send = async (rules: readonly AroundDefinition[], definition: RouteDefinition, address = "POST /pay/5") => {
    const { outcome, errors } = await ask(rules, definition, { address, caller, counts });
    const last = errors.at(-1);
    const { retryAfterSeconds = 0 } = last instanceof RouteRefusal ? last.failure : {};
    return { got: outcome.failure?.code ?? ("body" in outcome && outcome.body), retryAfterSeconds };
  };
  return { questions, send };
}

test("(S) a repeat of what is saved passes a full limit, takes no place further in, and gets what the rules leave of it", async () => {
  let seen = 0;
  const limited = around("/pay/*", { limit: "2 per day" }, async (_, next) => {
    seen += 1;
    await next();
  });
  const mask = around("/pay/*", async (_, next) => `${(await next()).status} without the amount`);
  const inner = around("*", { limit: "3 per day" });
  const { send, questions } = payingApp(saved);
  const rules = [limited, mask, inner];
  const got = [];
  for (const _ of [1, 2, 3, 4, 5]) {
    got.push((await send(rules, pay())).got);
  }
  // The first two find a free place, and the others a full limit. No one can tell from the answer.
  assert.deepEqual([...new Set(got), seen], ["200 without the amount", 5]);
  assert.equal(questions.filter((question) => question === "run").length, 2);
  const other = route("GET /other", { handle: () => "other" });
  const others = [await send(rules, other, "GET /other"), await send(rules, other, "GET /other")];
  assert.deepEqual([others[0]?.got, others[1]?.got], ["other", over]);
  // Nor in the limit of the route itself: after three repeats, its second place is still free.
  const own = payingApp(saved);
  const one = [around("*", { limit: "1 per day" })];
  const definition = pay({ limit: "2 per day" });
  for (const some of [one, one, one, one, []]) {
    await own.send(some, definition);
  }
  assert.equal(own.questions.filter((question) => question === "run").length, 2);
});

test("(S) a request that is not saved hears only of the full limit, whatever else is wrong with it", async () => {
  const denied = async () => refusal("access.denied");
  const cases: readonly (readonly [ReturnType<typeof payingApp>, string])[] = [
    [payingApp(undefined), "POST /pay/5"],
    [payingApp(refusal("request.key_reused")), "POST /pay/5"],
    [payingApp(refusal("data.not_found")), "POST /pay/5"],
    [payingApp(saved), "POST /pay/much"],
    [payingApp(saved, { refusalFor: denied }), "POST /pay/5"],
    [payingApp(saved, { isRepeatable: false }), "POST /pay/5"],
  ];
  for (const [index, [app, address]] of cases.entries()) {
    const definition = pay({ limit: "2 per day" });
    const get = route("GET /pay/:amount", { limit: "2 per day", handle: () => "" });
    const rule = around("*", { limit: "2 per day" });
    await app.send([rule], get, "GET /pay/5");
    await app.send([rule], get, "GET /pay/5");
    const { got, retryAfterSeconds } = await app.send([rule], definition, address);
    assert.deepEqual([got, app.questions.includes("run")], [over, false], `case ${index}`);
    // The first request can be saved a moment later, so whoever has a key comes back soon. The place itself takes a day.
    const isLooked = index < cases.length - 1;
    assert.ok(isLooked ? retryAfterSeconds === 600 : retryAfterSeconds > 80_000, `case ${index}: ${retryAfterSeconds}`);
  }
});

test("(S) behind a full limit, a request that still runs or cannot be shown again says so, and a rule further in can refuse", async () => {
  const limit = around("*", { limit: "2 per day" });
  const get = route("GET /pay/:amount", { handle: () => "" });
  const closed = around("POST /pay/*", () => refuse("Closed."));
  for (const [found, rules, code] of [
    [refusal("request.in_progress"), [limit], "request.in_progress"],
    [refusal("request.replay_unavailable"), [limit], "request.replay_unavailable"],
    [saved, [limit, closed], "action.refused"],
  ] as const) {
    const { send, questions } = payingApp(found);
    await send(rules, get, "GET /pay/5");
    await send(rules, get, "GET /pay/5");
    assert.equal((await send(rules, pay())).got, code);
    assert.deepEqual(questions.includes("run"), false);
  }
});

test("(S) ten repeats in an hour pass a full limit, over all routes, because the code of rules runs for each", async () => {
  let runs = 0;
  const limit = around("*", { limit: "2 per day" }, async (_, next) => {
    runs += 1;
    await next();
  });
  const { send } = payingApp(saved);
  const refund = route("POST /refund", { writes: ["project"], action: "project.refund", handle: () => "" });
  const all = [];
  for (let index = 0; index < 13; index += 1) {
    all.push(await (index % 2 === 0 ? send([limit], pay()) : send([limit], refund, "POST /refund")));
  }
  // Two find a free place, and ten pass.
  assert.deepEqual(
    all.map(({ got }) => got),
    [...Array.from({ length: 12 }, () => "paid"), over],
  );
  assert.deepEqual([runs, all[12]?.retryAfterSeconds], [12, 600]);
});

test("(S) after 60 looks in a minute, no key is looked at any more, on whatever route", async () => {
  const { send, questions } = payingApp(undefined);
  const limit = around("*", { limit: "2 per day" });
  const refund = route("POST /refund", { writes: ["project"], action: "project.refund", handle: () => "" });
  const all = [];
  for (let index = 0; index < 62; index += 1) {
    all.push(await (index % 2 === 0 ? send([limit], pay()) : send([limit], refund, "POST /refund")));
  }
  assert.deepEqual(new Set(all.slice(2).map(({ got }) => got)), new Set([over]));
  assert.equal(questions.filter((question) => question === "look").length, 60);
  questions.length = 0;
  const { got, retryAfterSeconds } = await send([limit], pay());
  assert.deepEqual([got, retryAfterSeconds <= 63, questions], [over, true, []]);
});
