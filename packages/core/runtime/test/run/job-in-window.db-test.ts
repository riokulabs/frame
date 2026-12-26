// What the window of a developer hears of the jobs of a running app (RFC 54 rule 37).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, known, started } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";

/** In place of the pipe to the window, each event is a line of the output. */
const withWindow = known.replace(
  "await runFor(",
  `const events = { writableLength: 0, on() {}, write(line, done) {
    console.log("told " + line.trim());
    if (line.includes('"app.running"')) console.log("helpdesk is running");
    done();
  } };
  await runFor(`,
);
assert.ok(withWindow.includes(`code: "auth.required" });`));
const script = withWindow.replace(`code: "auth.required" });`, `code: "auth.required" }, { events });`);

const files = {
  "features/notes.ts": `import { allow, defineRole, job, route, string } from "@unpublished/sdk";
    export const clerk = defineRole("clerk", { grants: [allow("ticket.promise")] });
    const input = { words: string({ required: true }) };
    export const slow = job("ticket.slow", { input, async run({ input, job }) {
      if (job.try < 3) throw new Error("It is down: " + input.words);
    } });
    export const once = job("ticket.once", { input, tries: 1, async run({ input }) { throw new Error("Never: " + input.words); } });
    export const promise = route("POST /promise", { action: "ticket.promise", writes: [], body: input,
      handle({ body, later }) {
        later(slow, body, { after: "3600 seconds" });
        later(once, body, { after: "3600 seconds" });
      } });`,
};
const typed = "what Ana typed";

/** Runs both jobs of one request to their end. Gives that request's number, and all that the app wrote. */
async function runBoth(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const { database, workspace, send, output } = await started(t, script, more, files);
  await addMember(database, workspace, { user: ana, roles: ["clerk"], known: ["clerk"] });
  const { status } = await send("POST", "/promise", { as: ana, body: { words: typed } });
  assert.equal(status, 204, output.stderr);
  const jobs = () =>
    database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom("sys_job").select(["request", "state"]).where("workspace_id", "=", workspace), {
        request: "text",
        state: "text",
      }),
    );
  const [first, second] = await jobs();
  assert.ok(first && first.request === second?.request);
  const end = Date.now() + 15_000;
  // The one that fails for good stays there.
  while ((await jobs()).some(({ state }) => state !== "failed")) {
    assert.ok(Date.now() < end, output.stderr);
    await database.transaction(workspace, async ({ build, run }) => {
      const at = stored("datetime", "2026-01-01T00:00:00Z");
      const all = build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspace);
      await run(all.where("state", "=", "later"));
    });
    await pause(20);
  }
  return { request: first.request, output };
}

test("(S) RFC 54 rule 37: each try of a job is one event with the number of its request, and none has what the job was given", async (t) => {
  const { request, output } = await runBoth(t);
  const told = [...output.stdout.matchAll(/^told (.*)$/gmu)].map(([, line = ""]) => JSON.parse(line));
  const ended = told.filter(({ event }) => event === "job.ended");
  const resultsOf = (name: string) => ended.filter(({ job }) => job === name).map(({ values }) => values.result);
  assert.deepEqual([resultsOf("ticket.slow"), resultsOf("ticket.once")], [["again", "again", "done"], ["failed"]]);
  for (const { run, values, ...entry } of ended) {
    assert.equal(entry.request, request);
    assert.match(run, /^[0-9a-f]{32}$/u);
    assert.ok(Number.isInteger(values.milliseconds));
  }
  assert.equal(new Set([request, ...ended.map(({ run }) => run)]).size, 5);
  assert.doesNotMatch(output.stdout + output.stderr, new RegExp(typed, "u"));
});

test("RFC 54 rule 15: in production, no line says that a job has ended", async (t) => {
  const { output } = await runBoth(t, { ...production, APP__CORE__ENVIRONMENT: "production" });
  assert.match(output.stdout, /"event":"job\.failed"/u);
  assert.doesNotMatch(output.stdout, /job\.ended|^told /mu);
});
