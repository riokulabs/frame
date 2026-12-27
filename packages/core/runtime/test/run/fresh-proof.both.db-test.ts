// The proof that somebody has just signed in opens what needs it, and stays in the framework (RFC 66 rule 3). Who asks is made
// up here: the token is the ID of the user. A real sign-in is in tests/fresh-sign-in.db-test.ts.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, codeOf, joined, known, started, tom } from "../support/app-with-rest.ts";

const hasProof = known.replace("user: bearer }", "user: bearer, proven: true }");
const code = {
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: ["ticket.look", "ticket.create"].map((right) => allow(right)) });`,
  // Everything that somebody can reach in what they are given, also what is hidden.
  "shared/look.ts": `import { inspect } from "node:util";
    export const look = (place: string, ...given: unknown[]) => {
      const shown = inspect(given, { depth: Infinity, showHidden: true, maxArrayLength: null, maxStringLength: null });
      console.log("looked at " + place + ": " + (/proven/i.test(shown) ? "THE PROOF" : shown.length > 100) + ".");
    };`,
  "hooks/look.ts": `import { defineHook } from "@unpublished/sdk"; import { look } from "../shared/look.ts";
    export const hook = defineHook("app.look", { on: "ticket.look", at: "before",
      run(...given) { look("hook", ...given); return undefined; } });`,
  "actions/ticket.ts": `import { defineAction, job, service } from "@unpublished/sdk"; import { look } from "../shared/look.ts";
    export const looks = service("looks", (...given) => ({ now: () => look("service", ...given) }));
    export const note = job("ticket.note", { async run(...given) { look("job", ...given); } });
    export const action = defineAction("ticket.look", {
      ...{ summary: "A test", input: {}, output: {}, risk: "low", writes: ["ticket"] },
      async run(ctx, ...more) {
        look("action", ctx, ...more);
        ctx.use(looks).now();
        await ctx.data.ticket!.create({ name: "Seen" });
        ctx.later(note, {});
        return {};
      } });`,
  "routes/look.ts": `import { route } from "@unpublished/sdk"; import { look } from "../shared/look.ts";
    export const all = route("GET /look", { handle(...given) { look("route", ...given); return { looked: true }; } });`,
};

test("(S) RFC 66 rule 3: the proof gives a role, and no code, job, history or repeat key has it", async (t) => {
  const { send, workspace, database, hasSent, output, said } = await started(t, hasProof, {}, code);
  await joined(database, workspace, ana, "core.owner");
  const tomId = await joined(database, workspace, tom, "agent");
  const headers = { "Idempotency-Key": '"once"' };
  const give = { as: ana, body: { member: tomId, role: "core.owner" }, headers };
  assert.equal((await send("POST", "/api/v1/core/role/give", give)).status, 200);

  assert.equal((await send("POST", "/api/v1/tickets/look", { as: tom, body: {}, headers })).status, 204);
  assert.equal((await send("GET", "/look", { as: tom })).status, 200);
  await said("looked at job");
  const places = ["action", "hook", "job", "route", "service"];
  assert.deepEqual(
    [...output.stdout.matchAll(/^looked at (.*)$/gmu)].map(([, what]) => what).toSorted(),
    places.map((place) => `${place}: true.`),
  );
  const { shown } = (await send("GET", "/api/spy", { as: tom })).json;
  assert.doesNotMatch(shown, /proven/iu);
  // Whatever is saved goes this way. The one word that the database knows of it is in the question for a sign-in.
  assert.deepEqual([hasSent("core.role.give"), hasSent("proven")], [true, false]);
  assert.doesNotMatch(output.stdout + output.stderr, /proven/iu);
});

test("(S) RFC 66 rule 3: a program that says who asks, and nothing of a proof, has none", async (t) => {
  const { send, workspace, database } = await started(t);
  await joined(database, workspace, ana, "core.owner");
  const body = { member: await joined(database, workspace, tom, "agent"), role: "core.owner" };
  const answer = await send("POST", "/api/v1/core/role/give", { as: ana, body });
  assert.deepEqual(codeOf(answer), [401, "auth.step_up_required"]);
});
