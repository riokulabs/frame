// A forgotten `await` before `can`. A promise is always true, so the code would show a price, or let somebody in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { around, type Can, refuse, route, service, serviceKind } from "@unpublished/contracts";
import type { RouteCaller } from "@unpublished/routes";
import { accountant, ask } from "../support/ruled-route.ts";

/** What `can` says to somebody who may do nothing. */
const hasRight = () => async () => false;
const line = (): { name: string; price?: number } => ({ name: "Chain", price: 4711 });
const forgetful = (can: Can) => {
  const shown = line();
  if (!can("line.read", "price")) {
    delete shown.price;
  }
  return shown;
};
const prices = service("prices", ({ can }) => ({ shown: () => forgetful(can) }));
const services = serviceKind.prepare(
  [{ kind: "service", name: "prices", owner: "app", file: "a.ts", definition: prices }],
  undefined,
);
const plain = route("GET /line", { handle: () => "done" });

test("(S) a can for which nobody waited shows no price, in a route, in a service and in a rule", async () => {
  const cases = {
    route: ask([], route("GET /line", { handle: ({ can }) => forgetful(can) }), { hasRight }),
    "beside others that were awaited": ask(
      [],
      route("GET /line", {
        async handle({ can }) {
          await can("line.read", "price");
          const shown = forgetful(can);
          await can("line.read", "price");
          return shown;
        },
      }),
      { hasRight },
    ),
    service: ask([], route("GET /line", { handle: ({ use }) => use(prices).shown() }), { hasRight, services }),
    "with a catch of its own": ask(
      [],
      route("GET /line", {
        handle: ({ can }) => (can("line.read", "price").catch(() => false) as unknown) && line(),
      }),
      { hasRight },
    ),
    "a refusal": ask(
      [],
      route("GET /line", { handle: ({ can }) => (can("line.read") as unknown) && refuse(`It costs ${line().price}.`) }),
      { hasRight },
    ),
    rule: ask([around("*", async ({ can }, next) => next().then(() => forgetful(can)))], plain, { hasRight }),
  };
  for (const [name, asked] of Object.entries(cases)) {
    const { outcome } = await asked;
    assert.equal(outcome.failure?.code, "system.unexpected", name);
    assert.doesNotMatch(JSON.stringify(outcome), /4711/u, name);
  }
});

test("(S) a rule that forgets to wait for its can lets nobody save anything", async () => {
  let saved = 0;
  const run: RouteCaller["changes"]["run"] = async () => {
    saved += 1;
    return assert.fail("The change ran.");
  };
  const caller = { ...accountant, changes: { ...accountant.changes, refusalFor: async () => undefined, run } };
  // The role of the route may save, so the rule is all that stands before it.
  const save = route("POST /line", { action: "line.save", writes: ["line"], runsAs: "robot", handle: () => undefined });
  const guard = around("*", async ({ can }, next) => {
    if (!can("line.send")) {
      refuse("No.");
    }
    return next();
  });
  assert.equal((await ask([guard], save, { hasRight, caller })).outcome.failure?.code, "system.unexpected");
  assert.equal(saved, 0);
});

test("a can that is kept, asked together with others or given back counts as awaited", async () => {
  const together = around("*", async ({ can }, next) => {
    await Promise.all([can("line.read"), next()]);
  });
  const good = route("GET /line", {
    async handle({ can }) {
      const kept = can("line.read", "price");
      const given = () => can("line.send");
      return [
        ...(await Promise.all([can("line.read"), given()])),
        await kept,
        await can("line.send").catch(() => true),
      ];
    },
  });
  const { outcome } = await ask([together], good, { hasRight });
  assert.deepEqual(outcome.failure === undefined && outcome.body, "[false,false,false,false]");
});

test("(S) in the body of a stream, can throws, so the stream breaks off without the price", async () => {
  const streamed = route("GET /line", {
    handle: ({ can }) =>
      new Response(
        new ReadableStream(
          {
            pull(to) {
              to.enqueue(new TextEncoder().encode(JSON.stringify(forgetful(can))));
              to.close();
            },
          },
          { highWaterMark: 0 }, // So it asks only when somebody reads, and that is after the code has ended.
        ),
      ),
  });
  const { outcome } = await ask([], streamed, { hasRight });
  const body = outcome.failure === undefined ? outcome.body : undefined;
  await assert.rejects(new Response(body).text(), /after the code had ended/u);
});
