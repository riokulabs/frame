// Jobs in a started app with two companies, and in two releases of it that run side by side. No test waits for a pause between two
// tries: it moves the time in the row.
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

test("while the list of companies is away, a job that makes no link ends, and one that does is tried again", async (t) => {
  const { ask, signIn, companies, change, cutControl, another } = await twoCompanies(t, { APP__CORE__JOB_PLACES: "0" });
  const cookie = await signIn("ana");
  for (const links of [0, 1]) {
    const sent = await ask("/w/acme/enqueue", { cookie, body: { links, after: long } });
    assert.equal(sent.status, 204);
  }
  /** Makes all that waits for its time due, until the rows that are left have these codes. */
  const untilLeft = async (codes: readonly string[]) => {
    for (const end = Date.now() + 15_000; ; await pause(50)) {
      const left = await change("acme", async ({ build, run, rows, workspaceId }) => {
        const found = await rows(build.selectFrom("sys_job").select("code").where("workspace_id", "=", workspaceId), {
          code: "text",
        });
        const later = build.updateTable("sys_job").set({ at: stored("datetime", "2026-01-01T00:00:00Z") });
        await run(later.where("workspace_id", "=", workspaceId).where("state", "=", "later"));
        return found.map(({ code }) => code);
      });
      if (JSON.stringify(left) === JSON.stringify(codes)) {
        return;
      }
      assert.ok(Date.now() < end, JSON.stringify(left));
    }
  };
  const worker = await another(); // It has never asked for the name of this company.
  cutControl(true);
  await untilLeft(["job.failed"]);
  cutControl(false);
  await untilLeft([]);
  const told = { workspace: companies.acme, sum: "15" };
  const link = `http://localhost:${worker.port}/w/acme/shown`;
  assert.deepEqual(await heardFrom(worker.ask, 2), [told, { ...told, link }]);
});

test("(S) a hidden record, one of another company and one that nobody has are refused for a job in the same words", async (t) => {
  const { ask, signIn, companies, change } = await twoCompanies(t);
  const [cookie, kims] = [await signIn("ana"), await signIn("kim")];
  const paid = async (company: string, own: string) => {
    const { json } = await ask(`/w/${company}/pay`, { cookie: own, body: { name: "Rent", amount: 5 } });
    return String(json[0]);
  };
  // Ana reads payments in Acme, and none in Birch.
  const [ofAcme, ofBirch] = [await paid("acme", cookie), await paid("birch", kims)];
  const show = (payment: string, own: string) => ask("/w/birch/show", { cookie: own, body: { payment } });
  const answers = [];
  for (const payment of [ofBirch, ofAcme, "019b0000-0000-7000-8000-000000000001"]) {
    const { status, json } = await show(payment, cookie);
    const { request: _, ...said } = json;
    answers.push({ status, ...said });
  }
  assert.deepEqual([answers[0]?.status, answers[0]?.code], [404, "data.not_found"]);
  assert.deepEqual(answers, Array(3).fill(answers[0]));
  const left = await change("birch", ({ build, rows, workspaceId }) =>
    rows(build.selectFrom("sys_job").select("id").where("workspace_id", "=", workspaceId), { id: "id" }),
  );
  assert.deepEqual(left, []);

  assert.equal((await show(ofBirch, kims)).status, 204);
  assert.deepEqual(await heardFrom(ask, 1), [{ workspace: companies.birch, name: "Rent" }]);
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

test("a job that only a newer release has waits beside the old one, and runs once as soon as the newer one is there", async (t) => {
  const { ask, signIn, companies, change, another, output } = await twoCompanies(t);
  const cookie = await signIn("ana");
  for (const links of [0, 1]) {
    assert.equal((await ask("/w/acme/enqueue", { cookie, body: { links, after: long } })).status, 204);
  }
  const at = stored("datetime", "2026-01-01T00:00:00Z");
  await change("acme", async ({ build, run, workspaceId }) => {
    const all = build.updateTable("sys_job").set({ name: "project.fresh", at, state: "waiting" });
    await run(all.where("workspace_id", "=", workspaceId));
  });
  const left = () =>
    change("acme", ({ build, rows, workspaceId }) =>
      rows(build.selectFrom("sys_job").select(["id", "state", "try", "code"]).where("workspace_id", "=", workspaceId), {
        ...{ id: "id", state: "text", try: "integer", code: "text" },
      }),
    );
  const untilStates = async (states: readonly string[]) => {
    for (const end = Date.now() + 40_000; ; await pause(50)) {
      const found = await left();
      if (JSON.stringify(found.map(({ state }) => state)) === JSON.stringify(states)) {
        return found;
      }
      assert.ok(Date.now() < end, JSON.stringify(found));
    }
  };
  const [one] = await untilStates(["parked", "parked"]);
  assert.deepEqual([one?.try, one?.code], [0, null]);
  assert.equal(output.stderr.split("project.fresh waits in the database").length, 2, "it says so once");

  // The input of one of them does not fit any more.
  await change("acme", async ({ build, run, workspaceId }) => {
    const odd = build
      .updateTable("sys_job")
      .set({ input: stored("json", {}) })
      .where("workspace_id", "=", workspaceId);
    await run(odd.where("id", "=", String(one?.id)));
  });
  const newer = await another({ RELEASE: "new" });
  // The old one can be faster and park it again. Then the newer one comes back to it after 15 seconds.
  const told = await heardFrom(newer.ask, 1, 40_000);
  const [failed] = await untilStates(["failed"]);
  assert.deepEqual([failed?.id, failed?.code], [one?.id, "input.invalid"]);
  assert.deepEqual([told, await heardFrom(ask, 0)], [[{ workspace: companies.acme, isFresh: true }], []]);
});

/** What so many jobs of the two companies have told at their end. */
async function heardFrom(ask: Awaited<ReturnType<typeof twoCompanies>>["ask"], count: number, withinMs = 15_000) {
  for (const end = Date.now() + withinMs; ; ) {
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
