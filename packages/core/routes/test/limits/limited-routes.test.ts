import assert from "node:assert/strict";
import { test } from "node:test";
import { type AroundDefinition, around, type RouteDefinition, route } from "@unpublished/contracts";
import { makeRequestCounts } from "@unpublished/routes";
import { accountant, ask } from "../support/ruled-route.ts";

/** One app that counts. Asking it gives the code of each refusal. Everybody belongs to the company `w1`, unless it says otherwise. */
function limitedApp() {
  const counts = makeRequestCounts(() => 0);
  return async (rules: readonly AroundDefinition[], definition: RouteDefinition, who = "ana", workspace = "w1") => {
    const { outcome } = await ask(rules, definition, { counts, who: () => who, workspace });
    return outcome.failure?.code;
  };
}
const over = "limit.exceeded";
const handle = () => "";
const report = route("GET /report", { handle });

test("(S) a limit counts for each caller, and one that is shared for each company alone", async () => {
  const asked = limitedApp();
  const [counts, open] = [makeRequestCounts(() => 0), route("GET /open", { from: "anyone", handle })];
  const each = [around("*", { limit: "1 per hour" })];
  const seen = [await asked(each, report), await asked(each, report), await asked(each, report, "tom")];
  assert.deepEqual(seen, [undefined, over, undefined]);
  const shared = [around("*", { limit: "1 per hour", by: "company" })];
  const first = [await asked(shared, report), await asked(shared, report, "tom")];
  assert.deepEqual([...first, await asked(shared, report, "tom", "w2")], [undefined, over, undefined]);
  // The same text in two companies, and nothing, which counts for the caller.
  const texts = [around("*", { limit: "1 per hour", by: ({ workspace }) => (workspace === "w3" ? undefined : "a") })];
  const second = [
    await asked(texts, report),
    await asked(texts, report, "tom"),
    await asked(texts, report, "ana", "w2"),
  ];
  assert.deepEqual(second, [undefined, over, undefined]);
  assert.deepEqual(
    [await asked(texts, report, "ana", "w3"), await asked(texts, report, "tom", "w3")],
    [undefined, undefined],
  );
  // Where nobody is signed in, no company is known. One stranger must not use up what all others have.
  const strangers = async (who: string) => (await ask(shared, open, { counts, who: () => who })).outcome.failure?.code;
  assert.deepEqual(
    [await strangers("1.2.3.4"), await strangers("1.2.3.4"), await strangers("1.2.3.5")],
    [undefined, over, undefined],
  );
  const broken = [around("*", { limit: "1 per hour", by: () => 5 as never })];
  assert.equal(await asked(broken, report), "system.unexpected");
});

test("(S) whoever has no right holds no place of the company, also not while that is looked up", async () => {
  const owners = ["core.owner"] as const;
  const changes = route("POST /report", { writes: ["project"], action: "project.report", handle });
  const ways: readonly (readonly [readonly AroundDefinition[], RouteDefinition])[] = [
    [[], route("GET /report", { roles: owners, handle })],
    [[around("*", { roles: owners })], report],
    [[], changes],
  ];
  for (const [later, definition] of ways) {
    const counts = makeRequestCounts(() => 0);
    const asked: string[] = [];
    const by = ({ now }: { readonly now: string }) => {
      asked.push(now);
      return "all";
    };
    const rules = [around("*", { limit: "1 per hour", by }), ...later];
    const askAs = async (now: string, mayDoIt: Promise<boolean>) => {
      const caller = {
        ...accountant,
        roles: async () => ((await mayDoIt) ? ["core.owner"] : ["accountant"]),
        changes: {
          refusalFor: async () =>
            (await mayDoIt) ? undefined : ({ ok: false, code: "access.denied", message: "" } as const),
          run: async () => ({ ok: false, code: "action.failed", message: "" }) as const,
          savedFor: async () => undefined,
          isRepeatable: false,
          check: () => {},
        },
      };
      return (await ask(rules, definition, { counts, caller, now })).outcome.failure?.code;
    };
    const lookedUp = Promise.withResolvers<boolean>();
    const ben = askAs("ben", lookedUp.promise);
    await new Promise((resolve) => setImmediate(resolve)); // As far as he gets without the answer.
    assert.notEqual(await askAs("ana", Promise.resolve(true)), over);
    lookedUp.resolve(false);
    assert.deepEqual([await ben, asked], ["access.denied", ["ana"]]);
  }
  // The roles of a rule come before its own limit.
  const both = [around("*", { roles: owners, limit: "1 per hour" })];
  const again = limitedApp();
  assert.deepEqual([await again(both, report), await again(both, report)], ["access.denied", "access.denied"]);
});

test("(S) a place is given back by another limit, and a company loses none to whoever has no right to the route", async () => {
  const asked = limitedApp();
  const [outer, inner] = [around("*", { limit: "2 per hour" }), around("*", { limit: "1 per hour", by: "company" })];
  // The second request of Ana is over the inner limit, so it counts in the outer one neither.
  assert.deepEqual([await asked([outer, inner], report), await asked([outer, inner], report)], [undefined, over]);
  assert.deepEqual([await asked([outer], report), await asked([outer], report)], [undefined, over]);
  const forbidden = route("GET /report", { roles: ["core.owner"], handle });
  const [own, shared] = [around("*", { limit: "2 per hour" }), around("*", { limit: "1 per hour", by: "company" })];
  const closed = around("*", { roles: ["core.owner"] });
  assert.equal(await asked([own, shared], forbidden), "access.denied");
  assert.equal(await asked([own, shared, closed], report), "access.denied");
  // Both counted for Ana, and none for the company.
  assert.deepEqual([await asked([own, shared], report), await asked([own, shared], report, "tom")], [over, undefined]);
  // What fails for another reason counts, or somebody could try as often as they like.
  const fails = route("GET /report", { limit: "1 per hour", handle: () => assert.fail() });
  assert.deepEqual([await asked([], fails), await asked([], fails)], ["ERR_ASSERTION", over]);
  // So does a repeat that finds a free place. Over the limit, a request with a key that nobody has used hears of it.
  const counts = makeRequestCounts(() => 0);
  const pay = route("POST /pay", { writes: ["project"], action: "project.pay", limit: "1 per hour", handle });
  const output = { answer: JSON.stringify({ status: 200, headers: {}, body: "paid" }) };
  const run = async () => ({ ok: true, output, hidden: false, repeated: true }) as const;
  const changes = {
    ...accountant.changes,
    refusalFor: async () => undefined,
    run,
    savedFor: async () => undefined,
    isRepeatable: true,
  };
  const repeat = async () => (await ask([], pay, { counts, caller: { ...accountant, changes } })).outcome;
  const [first, second] = [await repeat(), await repeat()];
  assert.deepEqual(["body" in first && first.body, second.failure?.code], ["paid", over]);
});

test("(S) 60 per minute of an open route count before every rule, and its own limit takes their place", async () => {
  const asked = limitedApp();
  let runs = 0;
  const rule = around("*", { limit: "1000 per minute" }, async (_, next) => {
    runs += 1;
    await next();
  });
  const codes = async (definition: RouteDefinition, requests: number, who: string) => {
    const all = await Promise.all(Array.from({ length: requests }, () => asked([rule], definition, who)));
    return all.filter((code) => code === undefined).length;
  };
  const open = route("GET /open", { from: "anyone", handle });
  assert.deepEqual([await codes(open, 70, "1.2.3.4"), runs, await codes(open, 1, "1.2.3.5")], [60, 60, 1]);
  // What the limit of a rule refuses still counts there. Or a stranger could keep the rules before it at work for ever.
  runs = 0;
  const few = route("GET /few", { from: "anyone", limit: "3 per hour", handle });
  const inner = around("*", { limit: "1 per hour" });
  for (const _ of [1, 2, 3, 4, 5]) {
    await asked([rule, inner], few, "1.2.3.4");
  }
  assert.equal(runs, 3);
  assert.equal(await codes(route("GET /rare", { from: "anyone", limit: "2 per day", handle }), 5, "1.2.3.4"), 2);
});
