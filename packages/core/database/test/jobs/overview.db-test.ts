// What somebody sees of the work at fixed times (RFC 43 rules 42 and 97), on both servers. It looks by the clock of the database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { jobStoreOf } from "../../src/jobs/jobs.ts";
import { schedulesIn } from "../../src/schedules/schedules.ts";
import { engines } from "../support/empty-database.ts";
import { planOf, prepareSchedules, times } from "../support/schedules.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const name = "invoice.find";
const plan = planOf("one", { [name]: "day at 08:00" });
const secret = "s3cret";

for (const engine of engines) {
  const desk = async (t: Parameters<typeof prepareSchedules>[0], companies: readonly string[]) => {
    const world = await prepareSchedules(t, engine, companies);
    const store = await world.open();
    await store.decide(plan, 0);
    await store.fill(plan, times);
    const { ask, ago, q } = world;
    const isIn = (seconds: number) => `${q("next")} = ${ago(seconds)}`;
    /** The state of the last run of a company, as its rows say it. Nothing for `state`: the row of the job is gone. */
    const set = async (
      workspace: string,
      change: string,
      job?: { readonly state: string; readonly tries?: number },
    ) => {
      await ask(`UPDATE sys_schedule SET ${change} WHERE workspace_id = '${workspace}'`);
      await ask(`DELETE FROM sys_job WHERE workspace_id = '${workspace}'`);
      if (job !== undefined) {
        await ask(
          `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, code, try, lost, form)
           VALUES ('${workspace}', '${idOf(1)}', '${name}', '${job.state}', ${ago(3_000_000)}, ${ago(3_000_000)},
             '{"first": "${secret}"}', '{"kind": "${secret}"}', 'r', 'job.failed', ${job.tries ?? 1}, 0, 1)`,
        );
      }
    };
    const see = async (only?: Parameters<typeof schedulesIn>[1]) => schedulesIn(store.database, only);
    return { ...world, store, set, see, isIn };
  };

  test(`${engine}: (S) each state of a run has its own word, and only one whose row is gone is done`, async (t) => {
    const { set, see, ago, ask } = await desk(t, [acme]);
    const [first] = (await see()).schedules;
    assert.deepEqual(
      [first?.run, first?.lastDue, first?.began, first?.leftOut, first?.lateSince],
      ["none", null, null, 0, null],
    );
    assert.match(String(first?.next), /T08:00:00\.000Z$/u);
    const run = `run = '${idOf(1)}', latest = ${ago(30)}, due_first = ${ago(30)}, due_last = ${ago(30)}`;
    const table = [
      ["waits", "NULL", { state: "waiting", tries: 0 }],
      ["waits", "NULL", { state: "running" }], // Right before its code.
      ["goes on", ago(20), { state: "running" }],
      ["tries again", ago(20), { state: "later" }],
      ["tries again", ago(20), { state: "waiting" }],
      ["started again", ago(20), { state: "waiting", tries: 0 }],
      ["unknown here", ago(20), { state: "parked" }],
      ["failed", ago(20), { state: "failed" }],
      ["done", ago(20), undefined],
    ] as const;
    for (const [word, began, job] of table) {
      await set(acme, `${run}, began = ${began}, left_out = 2`, job);
      const before = [await ask("SELECT * FROM sys_schedule"), await ask("SELECT * FROM sys_job")];
      const { schedules } = await see();
      const [one] = schedules;
      const code = word === "failed" ? "job.failed" : null;
      assert.deepEqual([one?.run, one?.code, one?.leftOut, one?.lateSince], [word, code, 2, null], JSON.stringify(job));
      assert.doesNotMatch(JSON.stringify(schedules), /s3cret/u);
      assert.deepEqual([await ask("SELECT * FROM sys_schedule"), await ask("SELECT * FROM sys_job")], before);
    }
    await ask(`UPDATE sys_schedule SET gone_at = ${ago(1)}`);
    assert.equal((await see()).schedules[0]?.next, null);
  });

  test(`${engine}: a time is late a minute after it was due, as long as no run has begun, and not in a suspended company`, async (t) => {
    const { set, see, isIn, ago, ask } = await desk(t, [acme]);
    const isLate = async () => (await see()).schedules[0]?.lateSince !== null;
    const table = [
      ["due for 50 seconds", isIn(50), undefined, false],
      ["due for 70 seconds", isIn(70), undefined, true],
      [
        "a run that waits for 50 seconds",
        `run = '${idOf(1)}', due_first = ${ago(50)}, ${isIn(-900)}`,
        "waiting",
        false,
      ],
      ["a run that waits for 70 seconds", `run = '${idOf(1)}', due_first = ${ago(70)}, ${isIn(-900)}`, "waiting", true],
      ["it has begun", `run = '${idOf(1)}', due_first = ${ago(70)}, began = ${ago(5)}, ${isIn(70)}`, "running", false],
      [
        "it has failed, and the next one is due",
        `run = '${idOf(1)}', began = ${ago(500)}, ${isIn(70)}`,
        "failed",
        true,
      ],
      ["the app no longer has it", `run = NULL, began = NULL, gone_at = ${ago(5)}, ${isIn(70)}`, undefined, false],
      ["the app has it again", `gone_at = NULL, ${isIn(70)}`, undefined, true],
    ] as const;
    for (const [what, change, state, late] of table) {
      await set(acme, change, state && { state });
      assert.equal(await isLate(), late, what);
    }
    await ask("UPDATE sys_workspace SET state = 'suspended'");
    assert.equal(await isLate(), false, "suspended");
  });

  test(`${engine}: what is late or has failed comes first, 100 are shown, and the last failed run stays for more than 30 days`, async (t) => {
    const many = Array.from({ length: 120 }, (_, index) => idOf(index + 1));
    const { set, see, isIn, store, ask, ago } = await desk(t, [acme, birch, ...many]);
    await set(idOf(119), isIn(70));
    await set(idOf(120), `run = '${idOf(1)}', began = ${ago(500)}`, { state: "failed" });
    const { schedules, notShown } = await see();
    assert.deepEqual(
      [schedules.slice(0, 2).map(({ workspaceId }) => workspaceId), schedules.length, notShown],
      [[idOf(119), idOf(120)], 100, 22],
    );
    assert.deepEqual(
      (await see({ workspaceId: birch })).schedules.map(({ workspaceId }) => workspaceId),
      [birch],
    );
    assert.deepEqual(await see({ name: "invoice.nothing" }), { schedules: [], notShown: 0 });
    // It failed 34 days ago. An older one of the same work goes.
    await ask(`UPDATE sys_job SET id = '${idOf(2)}'`);
    const jobs = jobStoreOf(store.database);
    await ask(`UPDATE sys_schedule SET run = '${idOf(2)}' WHERE workspace_id = '${idOf(120)}'`);
    assert.equal(await jobs.removeFailed(), 0);
    await ask(`UPDATE sys_schedule SET run = '${idOf(3)}' WHERE workspace_id = '${idOf(120)}'`);
    assert.equal(await jobs.removeFailed(), 1);
    // Also of work that the app no longer has: without its job, it would be shown as done. It goes after the row of its schedule.
    await set(idOf(120), `run = '${idOf(1)}', gone_at = ${ago(1)}`, { state: "failed" });
    assert.equal(await jobs.removeFailed(), 0);
    assert.equal((await see({ workspaceId: idOf(120) })).schedules[0]?.run, "failed");
    await ask(`DELETE FROM sys_schedule WHERE workspace_id = '${idOf(120)}'`);
    assert.equal(await jobs.removeFailed(), 1);
  });
}
