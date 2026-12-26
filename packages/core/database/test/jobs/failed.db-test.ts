// Failed jobs that somebody looks at and starts again by hand, on both servers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { failedJobsOf } from "../../src/schedules/schedules.ts";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const token = "019b0000-0000-7000-8000-00000000f001";
const day = 86_400;

for (const engine of engines) {
  const prepare = async (t: Parameters<typeof prepareJobs>[0]) => {
    const own = await prepareJobs(t, engine);
    const [first, second] = [failedJobsOf(await own.open()), failedJobsOf(await own.open())];
    /** All of a row but its times. */
    const whole = async (number: number) => {
      const [row] = await own.ask(`SELECT * FROM sys_job WHERE id = '${idOf(number)}'`);
      const { at, first_due, ...others } = row ?? {};
      return others;
    };
    return { ...own, first, second, whole };
  };

  test(`${engine}: a failed job is as new, and keeps its ID, its input and whoever caused it`, async (t) => {
    const { add, ask, rows, first, whole } = await prepare(t);
    await add([{ number: 1, state: "failed", at: -day, token, try: 10, lost: 2 }]);
    await ask(
      `UPDATE sys_job SET code = 'job.too_many', chain = '{"ticket.confirm": 32}', up_to = 500, secret = '${token}'`,
    );
    const before = await whole(1);
    assert.equal(await first.retry(idOf(1)), "started");
    const { request, ...after } = await whole(1);
    assert.match(String(request), /^[0-9a-f]{32}$/u);
    const { request: _, ...same } = before;
    const fresh = { state: "waiting", token: null, chain: null, code: null };
    assert.deepEqual(
      { ...after, try: Number(after["try"]), lost: Number(after["lost"]) },
      { ...same, ...fresh, try: 0, lost: 0 },
    );
    assert.equal((await rows())[0]?.seconds, 0);
    const [{ due } = {}] = await ask("SELECT COUNT(*) AS due FROM sys_job WHERE first_due = at");
    assert.equal(Number(due), 1);
  });

  test(`${engine}: a job that has not failed is left alone, and two commands at once start one job once`, async (t) => {
    const { add, rows, pool, first, second } = await prepare(t);
    const states = ["waiting", "later", "running", "parked"] as const;
    await add(states.map((state, index) => ({ number: index + 1, state, at: 500, token, try: 3 })));
    const before = await rows();
    const answers = await Promise.all(states.map((_, index) => first.retry(idOf(index + 1))));
    assert.deepEqual([answers, await first.retry(idOf(99))], [states, undefined]);
    assert.deepEqual(await rows(), before);
    await add([{ number: 9, state: "failed" }]);
    const both = await Promise.all([first, second].map((one) => one.retry(idOf(9))));
    assert.deepEqual(both.sort(), ["started", "waiting"]);
    // Another program has begun to start it, and saves that only after we have asked.
    await add([{ number: 10, state: "failed" }]);
    const late = await pool.use(async ({ query }) => {
      await query(engine === "postgres" ? "BEGIN" : "START TRANSACTION", []);
      await query(`UPDATE sys_job SET state = 'waiting' WHERE workspace_id = '${acme}' AND id = '${idOf(10)}'`, []);
      const answer = first.retry(idOf(10));
      await query("COMMIT", []);
      return answer;
    });
    assert.equal(late, "waiting");
  });

  test(`${engine}: all of one name are started again in every company, and one that fails meanwhile is not`, async (t) => {
    const { add, ask, first, second } = await prepare(t);
    await add(
      [
        ...Array.from({ length: 501 }, (_, index) => ({
          number: index + 1,
          workspace: index % 2 === 0 ? acme : birch,
        })),
        { number: 600, name: "ticket.other" },
        { number: 601, at: 60 }, // It fails while the command runs.
      ].map((row) => ({ at: -5, ...row, state: "failed" })),
    );
    await add([{ number: 700, state: "parked" }]);
    assert.deepEqual(await first.retryNamed("ticket.confirm"), { started: 501, others: 0 });
    const states = await ask(
      "SELECT state, COUNT(*) AS count, COUNT(DISTINCT request) AS requests FROM sys_job GROUP BY state ORDER BY state",
    );
    assert.deepEqual(
      states.map(({ state, count, requests }) => [state, Number(count), Number(requests)]),
      [
        ["failed", 2, 1],
        ["parked", 1, 1],
        ["waiting", 501, 501],
      ],
    );
    assert.deepEqual(await first.retryNamed("ticket.nothing"), { started: 0, others: 0 });
    await ask("UPDATE sys_job SET state = 'failed', at = first_due WHERE state = 'waiting'");
    const both = await Promise.all([first, second].map((one) => one.retryNamed("ticket.confirm")));
    assert.equal((both[0]?.started ?? 0) + (both[1]?.started ?? 0), 501);
  });

  test(`${engine}: (S) the list has the newest 100 without an input or an asker, for one name or company too`, async (t) => {
    const { add, ask, first } = await prepare(t);
    await add(
      [
        ...Array.from({ length: 101 }, (_, index) => ({ number: index + 1, at: -index - 1 })),
        { number: 200, at: -1000, name: "ticket.other", workspace: birch },
      ].map((row) => ({ ...row, state: "failed" })),
    );
    await add([{ number: 300, state: "running", token }]);
    await ask("UPDATE sys_job SET code = 'job.failed'");
    const all = await first.list();
    assert.deepEqual([all.jobs.length, all.more, all.jobs[0]?.id, all.jobs[99]?.id], [100, true, idOf(1), idOf(100)]);
    const { jobs, more } = await first.list({ name: "ticket.other" });
    const [one] = jobs;
    assert.ok(one);
    const { since, ...others } = one;
    assert.deepEqual(
      [others, more],
      [{ id: idOf(200), name: "ticket.other", workspaceId: birch, code: "job.failed" }, false],
    );
    assert.ok(Math.abs(Date.parse(since) - Date.now() + 1_000_000) < 60_000, since);
    assert.deepEqual((await first.list({ workspaceId: birch })).jobs, [one]);
    assert.deepEqual((await first.list({ workspaceId: birch, name: "ticket.confirm" })).jobs, []);
  });
}
