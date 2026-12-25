// Somebody pays, the answer gets lost, and a limit is full when they send the same request again. In a whole app.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ana, codeOf, joined, started, tom } from "../support/app-with-rest.ts";
import { connected } from "../support/started-app.ts";

const files = {
  "routes/pay.ts": `import { around, id, route } from "@unpublished/sdk";
    let isHolding = false;
    process.once("hold" as never, () => { isHolding = true; console.log("will hold"); });
    export const daily = around("/shop/*", { limit: "1 per day" }, async (_, next) => {
      await next();
      if (isHolding) { console.log("holding"); await new Promise(() => {}); }
    });
    const paying = (action: string) => ({ writes: ["ticket"], action, params: { ticket: id("ticket") } }) as const;
    export const inRule = route("POST /shop/:ticket/pay", { ...paying("ticket.pay"),
      handle: async ({ data }) => [(await data.ticket.create({ name: "Paid" })).id] });
    export const atRoute = route("POST /stand/:ticket/pay", { ...paying("ticket.buy"), limit: "1 per day",
      handle: async ({ data }) => [(await data.ticket.create({ name: "Paid" })).id] });
    let tries = 0;
    export const fails = route("POST /late/:ticket/pay", { ...paying("ticket.late"), limit: "2 per day",
      async handle({ data }) {
        await data.ticket.create({ name: "Late" });
        if (++tries === 1) throw new Error("The first one fails.");
        return ["late"];
      } });
    export const slow = route("POST /slow/:ticket/pay", { ...paying("ticket.slow"), limit: "1 per day",
      async handle({ data }) {
        await data.ticket.create({ name: "Slow" });
        console.log("waiting");
        await new Promise((goOn) => process.once("goOn" as never, goOn));
        return ["slow"];
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["ticket.create", "ticket.read", "ticket.pay", "ticket.buy", "ticket.late", "ticket.slow"];
    export const agent = defineRole("agent", { grants: all.map((right) => allow(right)) });`,
};

async function shop(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  const { database, workspace, send } = app;
  const member = await joined(database, workspace, ana, "agent");
  await joined(database, workspace, tom, "agent");
  const { json } = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Open" } });
  const pay = (where: string, key: string, as = ana) =>
    send("POST", `/${where}/${json.id}/pay`, { as, headers: { "Idempotency-Key": key } });
  const names = async () => (await app.rows()).tickets.map(({ name }) => name);
  return { ...app, member, ticket: String(json.id), pay, names };
}

test("(S) whoever lost an answer gets it behind a full limit and pays once, as long as they may still see it", async (t) => {
  const { pay, names, rows, database, workspace, member, ticket } = await shop(t);
  for (const where of ["shop", "stand"]) {
    const answers = [await pay(where, "k1"), await pay(where, "k1"), await pay(where, "k1")];
    assert.deepEqual(
      answers.map(({ status, json }) => [status, json]),
      Array.from({ length: 3 }, () => [200, answers[0]?.json]),
    );
    assert.deepEqual(codeOf(await pay(where, "k2")), [429, "limit.exceeded"], where);
  }
  assert.deepEqual(await names(), ["Open", "Paid", "Paid"]);
  assert.deepEqual((await rows()).actions, ["ticket.buy", "ticket.create", "ticket.pay"]);
  // What failed left its key free, so the second one runs. The third finds the limit full.
  const late = [await pay("late", "k1", tom), await pay("late", "k1", tom), await pay("late", "k1", tom)];
  assert.deepEqual(
    late.map(({ status }) => status),
    [500, 200, 200],
  );
  assert.deepEqual(await names(), ["Late", "Open", "Paid", "Paid"]);
  // The request names a record that is gone, and then nobody has the right any more.
  await database.transaction(workspace, async ({ build, run }) => {
    await run(build.deleteFrom("ticket").where("workspace_id", "=", workspace).where("id", "=", ticket));
  });
  assert.deepEqual(codeOf(await pay("stand", "k1")), [409, "request.replay_unavailable"]);
  await database.transaction(workspace, async ({ build, run }) => {
    await run(
      build.deleteFrom("sys_member_role").where("workspace_id", "=", workspace).where("member_id", "=", member),
    );
  });
  for (const where of ["shop", "stand"]) {
    const { status, json } = await pay(where, "k1");
    assert.deepEqual(
      [status, json.code, Object.keys(json).sort()],
      [429, "limit.exceeded", ["code", "fix", "request", "retry", "status", "title"]],
    );
  }
});

test("(S) behind a full limit, a request whose first one still saves hears that, and nothing runs twice", async (t) => {
  const { pay, names, said, tell } = await shop(t);
  const first = pay("slow", "k1");
  await said("waiting\n");
  assert.deepEqual(codeOf(await pay("slow", "k1")), [409, "request.in_progress"]);
  tell("goOn");
  assert.equal((await first).status, 200);
  assert.deepEqual((await pay("slow", "k1")).json, ["slow"]);
  assert.deepEqual(await names(), ["Open", "Slow"]);
});

test("(S) whoever is broken off behind a full limit, after their saved answer was found, does not hear that nothing was saved", async (t) => {
  const { pay, said, tell, port, ended } = await shop(t);
  assert.equal((await pay("shop", "k1")).status, 200);
  tell("hold");
  await said("will hold\n");
  const answer = pay("shop", "k1");
  await said("holding\n");
  tell("SIGTERM");
  while ((await connected("127.0.0.1", port)) !== "ECONNREFUSED") {
    // The process ends by itself after a while, so this ends too.
  }
  tell("SIGTERM"); // The second stop waits for nothing that still runs.
  const { status, json } = await answer;
  // With its key, the same request can be sent again and gets the saved answer.
  assert.deepEqual([status, json.code, json.retry], [503, "system.outcome_unknown", true]);
  await ended;
});
