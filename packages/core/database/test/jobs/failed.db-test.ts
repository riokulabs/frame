// Failed jobs that somebody looks at and starts again by hand, on both servers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { failedJobsOf } from "../../src/schedules/schedules.ts";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { acme, idOf } from "../support/tables.ts";

const token = "019b0000-0000-7000-8000-00000000f001";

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
}
