// When a request that a limit refuses gives its places in the limits further out back, and when it does not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AroundDefinition, around, refuse, route } from "@unpublished/contracts";
import { makeRequestCounts } from "@unpublished/routes";
import { ask } from "../support/ruled-route.ts";

const over = "limit.exceeded";

/** Ana asks this route so often, one request after the other or all at once. Gives the code of each refusal. */
function anaAsks(rules: readonly AroundDefinition[], limit?: "5 per hour") {
  const counts = makeRequestCounts(() => 0);
  const report = route("GET /report", { ...(limit && { limit }), handle: () => "" });
  const once = async () => (await ask(rules, report, { counts, who: () => "ana" })).outcome.failure?.code;
  return {
    async inTurn(requests: number) {
      const codes = [];
      for (let index = 0; index < requests; index += 1) {
        codes.push(await once());
      }
      return codes;
    },
    atOnce: (requests: number) => Promise.all(Array.from({ length: requests }, once)),
  };
}

test("(S) the code of a rule runs exactly as often as the limit before it says, whatever refuses the request further in", async () => {
  let runs = 0;
  const paid = async (_: unknown, next: () => Promise<unknown>) => {
    runs += 1;
    await new Promise((resolve) => setImmediate(resolve)); // As a service that takes its time.
    await next();
  };
  const ten = { limit: "10 per hour" } as const;
  const inSame = [around("*", ten, paid)];
  const inOther = [around("*", ten), around("*", paid)];
  const ends = (end: () => never) => () => {
    runs += 1;
    return end();
  };
  const throws = [
    around(
      "*",
      ten,
      ends(() => assert.fail("no")),
    ),
  ];
  const refuses = [
    around(
      "*",
      ten,
      ends(() => refuse("No.")),
    ),
  ];
  for (const [index, rules] of [inSame, inOther, throws, refuses].entries()) {
    for (const how of ["inTurn", "atOnce"] as const) {
      runs = 0;
      const ana = anaAsks(rules, "5 per hour");
      const first = await ana[how](20);
      const later = await ana[how](20);
      assert.deepEqual([runs, new Set(later)], [10, new Set([over])], `rule ${index}, ${how}`);
      // The route has only five places. The other five are refused there, after the code has run.
      assert.equal(first.filter((code) => code === undefined).length, index < 2 ? 5 : 0);
    }
  }
});

test("(S) a function in by is code too, also if its own limit is the one that is full", async () => {
  let runs = 0;
  const by = () => {
    runs += 1;
    return "all";
  };
  const ana = anaAsks([around("*", { limit: "10 per hour" }), around("*", { limit: "5 per hour", by })]);
  const codes = await ana.inTurn(20);
  assert.deepEqual([runs, codes.filter((code) => code === undefined).length], [10, 5]);
});

test("(S) without code in between, a request that a limit refuses counts in no other limit", async () => {
  const outer = around("*", { limit: "10 per hour" });
  const between = [around("*", { roles: ["accountant"] }), around("*", { limit: "9 per hour", by: "company" })];
  const code = around("*", async (_, next) => void (await next()));
  const afterCode = around("*", { limit: "10 per hour" });
  const inner = around("*", { limit: "5 per hour" });
  // The second one has code before both limits, which counts only for the places that were taken before it.
  for (const [place, rules] of [
    [outer, [outer, ...between, inner]],
    [afterCode, [code, afterCode, inner]],
  ] as const) {
    const counts = makeRequestCounts(() => 0);
    const report = route("GET /report", { handle: () => "" });
    const send = async (some: readonly AroundDefinition[]) =>
      (await ask(some, report, { counts, who: () => "ana" })).outcome.failure?.code;
    for (let index = 0; index < 20; index += 1) {
      assert.equal(await send(rules), index < 5 ? undefined : over);
    }
    const left = [];
    for (let index = 0; index < 6; index += 1) {
      left.push(await send([place]));
    }
    assert.deepEqual(left, [...Array.from({ length: 5 }, () => undefined), over]);
  }
});
