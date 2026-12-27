// Jobs in a started app with two companies, and in two releases of it that run side by side. No test waits for a pause between two
// tries: it moves the time in the row.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { stored } from "@unpublished/database";
import { twoCompanies } from "./support/two-companies.ts";

const long = 3_600;

test("(S) jobs of two companies at the same moment each have their own records, ID and links", async (t) => {
  const { ask, signIn, companies, port } = await twoCompanies(t);
  const cookie = await signIn("ana");
  const kims = await signIn("kim");
  for (const [company, own] of [
    ["acme", cookie],
    ["birch", kims],
  ] as const) {
    assert.equal((await ask(`/w/${company}/enqueue`, { cookie: own, body: { links: 2, after: 0 } })).status, 204);
  }
  const told = await heardFrom(ask, 2);
  const of = (company: "acme" | "birch", sum: string) => ({
    ...{ workspace: companies[company], sum },
    link: `http://localhost:${port}/w/${company}/shown`,
  });
  assert.deepEqual(new Set(told), new Set([of("acme", "15"), of("birch", "150")]));
});

test("(S) a job that a token started runs for its member, and not any more once the token was stopped", async (t) => {
  const { ask, companies, change, tokenFor } = await twoCompanies(t);
  const token = await tokenFor("acme");
  const enqueue = async (after: number) => {
    const { status, json } = await ask("/w/acme/enqueue", { token, body: { links: 0, after } });
    assert.equal(status, 204, JSON.stringify(json));
  };
  await enqueue(0);
  assert.deepEqual(await heardFrom(ask, 1), [{ workspace: companies.acme, sum: "15" }]);

  await enqueue(long);
  const rows = await change("acme", async ({ build, run, rows, workspaceId }) => {
    const at = stored("datetime", "2026-01-01T00:00:00Z");
    await run(build.updateTable("sys_token").set({ stopped_at: at }).where("workspace_id", "=", workspaceId));
    await run(build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspaceId));
    const all = build
      .selectFrom("sys_job")
      .select(["asker", "input", "request", "secret"])
      .where("workspace_id", "=", workspaceId);
    return rows(all, { asker: "json", input: "json", request: "text", secret: "id" });
  });
  assert.equal(rows.length, 1);
  assert.doesNotMatch(JSON.stringify(rows), new RegExp(token));
  const codes = () =>
    change("acme", ({ build, rows, workspaceId }) =>
      rows(build.selectFrom("sys_job").select(["state", "code"]).where("workspace_id", "=", workspaceId), {
        ...{ state: "text", code: "text" },
      }),
    );
  for (const end = Date.now() + 15_000; (await codes())[0]?.state !== "failed"; await pause(50)) {
    assert.ok(Date.now() < end, JSON.stringify(await codes()));
  }
  assert.equal((await codes())[0]?.code, "auth.token_ended");
  assert.equal((await heardFrom(ask, 1)).length, 1, "none of its code ran");
});

/** What so many jobs of the two companies have told at their end. */
async function heardFrom(ask: Awaited<ReturnType<typeof twoCompanies>>["ask"], count: number) {
  for (const end = Date.now() + 15_000; ; ) {
    // Right after an outage, the app can still answer that it cannot be reached.
    const { json: all } = await ask("/told");
    const ended = Array.isArray(all) ? all.filter((one) => "workspace" in one) : [];
    if (ended.length >= count) {
      return ended;
    }
    assert.ok(Date.now() < end, JSON.stringify(all));
    await pause(20);
  }
}
