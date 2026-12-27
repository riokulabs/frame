// A failed run of work at fixed times that somebody starts again (RFC 43 rule 99), on both servers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { jobStoreOf } from "../../src/jobs/jobs.ts";
import { failedJobsOf } from "../../src/schedules/schedules.ts";
import { engines, onceOf } from "../support/empty-database.ts";
import { planOf, prepareSchedules, times } from "../support/schedules.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const once = onceOf(test);

const name = "invoice.find";
const plan = planOf("one", { [name]: "day at 08:00" });
const runs = { plan, times, roles: new Map([[name, "robot"]]) };

for (const engine of engines) {
  const desk = async (t: Parameters<typeof prepareSchedules>[0], companies: readonly string[]) => {
    let clock = new Date("2026-03-02T00:00:00Z");
    const world = await prepareSchedules(t, engine, companies);
    const store = await world.open(() => clock);
    await store.decide(plan, 0);
    await store.fill(plan, times);
    const jobs = jobStoreOf(store.database, () => clock);
    /** It is 08:00 on this day in March, and what is due gets its run. */
    const at = async (day: string) => {
      clock = new Date(`2026-03-${day}T08:00:00Z`);
      await store.makeRuns(runs);
    };
    /** Its code begins. Gives the function that lets it fail. */
    const begin = async (workspaceId: string) => {
      const [job] = await jobs.take(workspaceId, 1);
      assert.ok(job);
      await store.begin({ workspaceId, name, id: job.id });
      return { id: job.id, fail: () => jobs.fail(job, "job.failed") };
    };
    const states = async () => (await world.jobs()).map(({ id, state }) => [id, state]);
    const last = async (workspace: string) =>
      (await world.rows(`workspace_id = '${workspace}'`))[0]?.slice(name.length + 3);
    // Two commands, each with connections of its own.
    const [first, second] = [failedJobsOf(store.database), failedJobsOf((await world.open()).database)];
    return { ...world, jobs, at, begin, states, last, first, second };
  };

  test(`${engine}: (S) a failed run that is started again stands for its own times alone, and never goes on beside another one`, async (t) => {
    const { at, begin, states, last, first, second, jobs, ask } = await desk(t, [acme]);
    await at("02");
    const monday = await begin(acme);
    await monday.fail();
    await at("03");
    const tuesday = await begin(acme);
    // That of Tuesday goes on.
    assert.deepEqual(
      [await first.retry(monday.id), await first.retryNamed(name)],
      ["other", { started: 0, others: 1 }],
    );
    await tuesday.fail();
    // Two commands at the same moment. The other one is the last run then, or finds it going on.
    const both = await Promise.all([first.retry(monday.id), second.retry(monday.id)]);
    assert.deepEqual(both.toSorted(), ["started", "waiting"]);
    assert.equal(await last(acme), "03-04 08:00 | 03-02 08:00 to 03-02 08:00 | began | 0");
    assert.equal(await first.retry(tuesday.id), "other");
    // Wednesday comes before its code has begun once more. It stands for Monday alone all the same.
    await at("04");
    assert.equal(await last(acme), "03-05 08:00 | 03-02 08:00 to 03-02 08:00 | began | 1");
    assert.deepEqual(
      (await states()).toSorted(),
      [
        [monday.id, "waiting"],
        [tuesday.id, "failed"],
      ].toSorted(),
    );
    // The next time finds it over.
    await ask(`UPDATE sys_job SET state = 'waiting' WHERE id = '${monday.id}'`);
    const [again] = await jobs.take(acme, 1);
    assert.ok(again);
    await jobs.done(again);
    await at("05");
    assert.equal(await last(acme), "03-06 08:00 | 03-05 08:00 to 03-05 08:00 | 0");
  });

  once(
    `${engine}: (S) by its name, the latest failed run of each company starts again, and none where another one goes on`,
    async (t) => {
      const many = Array.from({ length: 130 }, (_, index) => idOf(index + 1));
      const { at, ask, first, last, states } = await desk(t, [acme, birch, ...many]);
      const failAll = () => ask("UPDATE sys_job SET state = 'failed', code = 'job.failed', at = '2026-01-01 00:00:00'");
      await at("02");
      await failAll();
      await at("03");
      await failAll();
      await at("04");
      await failAll();
      await ask(`DELETE FROM sys_job WHERE workspace_id = '${birch}'`);
      await at("05"); // Everybody has a new run now, and only in one company it stays.
      await ask(`DELETE FROM sys_job WHERE state = 'waiting' AND workspace_id <> '${birch}'`);
      await ask(`UPDATE sys_job SET state = 'failed' WHERE workspace_id = '${birch}'`);
      assert.deepEqual(await first.retryNamed(name), { started: 132, others: 0 });
      const wednesday = "03-06 08:00 | 03-04 08:00 to 03-04 08:00 | began | 0";
      assert.deepEqual([await last(acme), await last(idOf(130))], [wednesday, wednesday]);
      assert.equal((await states()).filter(([, state]) => state === "waiting").length, 132);
      assert.deepEqual(await first.retryNamed(name), { started: 0, others: 131 });
      // A plain job with this name, from a release in which the work was none at fixed times, or is none any more.
      await ask(
        `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, try, lost, form)
       VALUES ('${birch}', '${idOf(900)}', '${name}', 'failed', '2026-01-01 00:00:00', '2026-01-01 00:00:00', '{}', '{}', 'r', 1, 0, 1)`,
      );
      assert.deepEqual(await first.retryNamed(name), { started: 1, others: 131 });
    },
  );
}
