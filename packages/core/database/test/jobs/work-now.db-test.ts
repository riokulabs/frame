// How the promised work of all companies stands (RFC 30 rule 36, RFC 43 rules 95 and 96), on both servers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { poolOf } from "../../src/connect/connect.ts";
import { jobStoreOf, tableOf } from "../../src/jobs/jobs.ts";
import { failedJobsOf, workNow } from "../../src/schedules/schedules.ts";
import { lookAtWork } from "../../src/schedules/work-now.ts";
import { inTransaction } from "../../src/transaction/transaction.ts";
import { engines } from "../support/empty-database.ts";
import { planOf, prepareSchedules, times } from "../support/schedules.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const name = "invoice.find";
const plan = planOf("one", { [name]: "day at 08:00" });
const roles = new Map([[name, "robot"]]);
const secret = "s3cret";
const day = 86_400;

for (const engine of engines) {
  const desk = async (t: Parameters<typeof prepareSchedules>[0], companies: readonly string[], own = plan) => {
    let clock = new Date("2026-03-02T00:00:00Z");
    const world = await prepareSchedules(t, engine, companies);
    const store = await world.open(() => clock);
    await store.decide(own, 0);
    await store.fill(own, times);
    const { ask, ago } = world;
    const see = () => workNow(store.database, AbortSignal.timeout(5_000), 5_000);
    /** Such as 60 for "between 60 and 70 seconds": a computer that is busy takes a moment. */
    const age = async () => {
      const { oldestMs } = await see();
      return oldestMs === undefined ? undefined : Math.floor(oldestMs / 10_000) * 10;
    };
    let number = 0;
    const addJob = (
      state: string,
      seconds: number,
      { workspace = acme, id = idOf(++number), of = "ticket.confirm" } = {},
    ) =>
      ask(
        `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, code, try, lost, form)
         VALUES ('${workspace}', '${id}', '${of}', '${state}', ${ago(seconds)}, ${ago(seconds)}, '{"note": "${secret}"}',
           '{"kind": "${secret}"}', 'r', 'job.failed', 1, 0, 1)`,
      );
    /** It is 08:00 on this day in March, and what is due gets its run. */
    const at = async (date: string) => {
      clock = new Date(`2026-03-${date}T08:00:00Z`);
      await store.makeRuns({ plan: own, times, roles });
    };
    const jobs = jobStoreOf(store.database, () => clock);
    return { ...world, store, see, age, addJob, at, jobs };
  };

  test(`${engine}: (S) the oldest job that is due and that nobody has taken counts, and only in an active company`, async (t) => {
    const { ask, addJob, age, see } = await desk(t, [acme, birch]);
    await ask(`UPDATE sys_workspace SET state = 'suspended' WHERE workspace_id = '${birch}'`);
    await ask("DELETE FROM sys_schedule");
    for (const [state, seconds, workspace] of [
      ["waiting", 900, birch],
      ["later", 900, birch],
      ["failed", 900, birch],
      ["later", -900, acme],
      ["parked", 900, acme],
      ["running", 900, acme],
    ] as const) {
      await addJob(state, seconds, { workspace });
    }
    assert.deepEqual(await see(), { failed: 0, schedules: [] });
    await addJob("waiting", 32);
    assert.equal(await age(), 30);
    // Its time has come, and no process wakes it.
    await addJob("later", 72);
    assert.equal(await age(), 70);
    await addJob("failed", day - 60);
    await addJob("failed", day + 60);
    // A computer whose own clock is wrong says the same.
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3_600_000 });
    assert.deepEqual([await age(), (await see()).failed], [70, 1]);
  });

  test(`${engine}: (S) a time that is due and has no run counts, unless it is left out or the app no longer has the work`, async (t) => {
    const { ask, age, addJob, ago, q } = await desk(t, [acme]);
    const run = idOf(500);
    for (const [what, change, state, expected] of [
      ["there was no run yet", "run = NULL", undefined, 90],
      ["the last run is done", `run = '${run}'`, undefined, 90],
      ["the last run has failed", `run = '${run}'`, "failed", 90],
      ["the last run goes on, so the time is left out", `run = '${run}', began = ${ago(500)}`, "running", undefined],
      ["the last run is tried again later", `run = '${run}', began = ${ago(500)}`, "later", undefined],
      ["the app no longer has it", `run = NULL, gone_at = ${ago(5)}`, undefined, undefined],
      ["its company is suspended", "run = NULL, gone_at = NULL", undefined, undefined],
    ] as const) {
      await ask("DELETE FROM sys_job");
      await ask(`UPDATE sys_schedule SET ${q("next")} = ${ago(92)}, ${change}`);
      if (state !== undefined) {
        await addJob(state, state === "later" ? -500 : 500, { id: run, of: name });
      }
      if (what.includes("suspended")) {
        await ask("UPDATE sys_workspace SET state = 'suspended'");
      }
      assert.equal(await age(), expected, what);
    }
  });

  test(`${engine}: (S) work that fails is a problem from its first failure until a run is done, and says the latest code`, async (t) => {
    const { at, see, jobs, ask, store, addJob } = await desk(t, [acme, birch]);
    // There the work has failed too, and that counts only once the company is active again.
    await ask(`UPDATE sys_workspace SET state = 'suspended' WHERE workspace_id = '${birch}'`);
    await addJob("failed", 900, { workspace: birch, id: idOf(700), of: name });
    await ask(`UPDATE sys_schedule SET run = '${idOf(700)}' WHERE workspace_id = '${birch}'`);
    const seen = async () => (await see()).schedules;
    const take = async () => (await jobs.take(acme, 1))[0] ?? assert.fail("Nothing waits.");
    const failing = (code: string, date = "03") => [
      { name, code, since: `2026-03-${date}T08:00:00.000Z`, workspaces: 1 },
    ];
    await at("02");
    await jobs.done(await take());
    await at("03");
    assert.deepEqual(await seen(), []);
    const first = await take();
    await jobs.fail(first, "ticket.closed");
    assert.deepEqual(await seen(), failing("ticket.closed"));
    // The next one waits, goes on, and fails too.
    await at("04");
    assert.deepEqual(await seen(), failing("ticket.closed"));
    const second = await take();
    assert.deepEqual(await seen(), failing("ticket.closed"));
    await jobs.fail(second, "job.timeout");
    assert.deepEqual(await seen(), failing("job.timeout"));
    // Somebody starts it again. That is no success yet.
    assert.equal(await failedJobsOf(store.database).retry(second.id), "started");
    assert.deepEqual(await seen(), failing("job.timeout"));
    await jobs.done(await take());
    assert.deepEqual(await seen(), []);
    // The next failure is a new one.
    await at("05");
    assert.deepEqual(await seen(), []);
    await jobs.fail(await take(), "job.failed");
    assert.deepEqual(await seen(), failing("job.failed", "05"));
    // An older one that somebody starts again is the last run now, and once it is done, all is well.
    assert.equal(await failedJobsOf(store.database).retry(first.id), "started");
    assert.deepEqual(await seen(), failing("job.failed", "05"));
    await jobs.done(await take());
    assert.deepEqual(await seen(), []);
    await at("06");
    await jobs.fail(await take(), "job.failed");
    await ask("UPDATE sys_schedule SET gone_at = latest");
    assert.deepEqual(await seen(), []);
  });

  test(`${engine}: (S) 20 names at most, what fails longest first, with the number of companies and nothing of what they gave`, async (t) => {
    const names = Array.from({ length: 22 }, (_, index) => `work.n${String(index + 10)}`);
    const { ask, addJob, see } = await desk(
      t,
      [acme, birch],
      planOf("many", Object.fromEntries(names.map((one) => [one, "30 minutes"]))),
    );
    for (const [index, of] of names.entries()) {
      for (const [place, workspace] of (index === 21 ? [acme, birch] : [acme]).entries()) {
        const id = idOf(100 + index * 2 + place);
        await addJob("failed", 1_000 + index + place, { workspace, id, of });
        await ask(`UPDATE sys_schedule SET run = '${id}' WHERE workspace_id = '${workspace}' AND name = '${of}'`);
      }
    }
    await ask(`UPDATE sys_job SET code = 'work.newer' WHERE workspace_id = '${acme}' AND name = 'work.n31'`);
    const found = await see();
    assert.deepEqual(
      found.schedules.map((one) => one.name),
      names.slice(2).toReversed(),
    );
    const { since, ...first } = found.schedules[0] ?? assert.fail();
    assert.deepEqual([first, found.failed], [{ name: "work.n31", code: "work.newer", workspaces: 2 }, 23]);
    assert.ok(Math.abs(Date.now() - 1_022_000 - Date.parse(since)) < 30_000, since);
    const text = JSON.stringify(found);
    assert.ok(![secret, acme, birch, idOf(100)].some((word) => text.includes(word)), text);
  });

  test(`${engine}: no statement of a look reads all jobs, also beside many of suspended companies`, async (t) => {
    const many = Array.from({ length: 60 }, (_, index) => idOf(index + 1));
    const { ask, store } = await desk(t, many);
    await ask(`UPDATE sys_workspace SET state = 'suspended' WHERE workspace_id <= '${idOf(20)}'`);
    const states = ["waiting", "later", "failed"];
    const rows = Array.from({ length: 9_000 }, (_, index) => {
      const state = states[index % 3];
      return `('${many[index % 60]}', '${idOf(1_000 + index)}', 'ticket.confirm', '${state}', '2026-01-01', '2026-01-01', '{}', '{}', 'r', 'job.failed', 0, 0, 1)`;
    });
    await ask(
      `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, code, try, lost, form) VALUES ${rows.join(", ")}`,
    );
    for (const table of ["sys_job", "sys_schedule", "sys_workspace"]) {
      await ask(engine === "postgres" ? `ANALYZE ${table}` : `ANALYZE TABLE ${table}`);
    }
    const sent: [string, readonly (string | number)[]][] = [];
    await inTransaction(engine, poolOf(store.database), "read", async (query, work) => {
      const table = tableOf(engine, query, work);
      const send: typeof table.send = (text, values) => {
        sent.push([text, values]);
        return table.send(text, values);
      };
      await lookAtWork({ ...table, send });
      const ofJobs = sent.filter(([text]) => text.includes("sys_job"));
      assert.equal(ofJobs.length, 6);
      for (const [text, values] of ofJobs) {
        const { rows: steps } = await table.send(`EXPLAIN ${text}`, values);
        const whole =
          engine === "postgres"
            ? steps.some((step) => /Seq Scan on sys_job/u.test(String(Object.values(step)[0])))
            : steps.some((step) => step["table"] === "j" && ["ALL", "index"].includes(String(step["type"])));
        assert.equal(whole, false, `${text}\n${steps.map((step) => Object.values(step).join(" ")).join("\n")}`);
      }
    });
  });
}
