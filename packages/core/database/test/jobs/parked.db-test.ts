// Jobs that wait for another release, and failed ones that go, on both servers. A test moves the times in the rows and does not wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tableOf } from "../../src/jobs/jobs.ts";
import { wakeParked } from "../../src/jobs/parked.ts";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const parked = { state: "parked" } as const;

for (const engine of engines) {
  test(`${engine}: a parked job loses no try, and only a release that knows its name and its form wakes it, at its old place`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, lost: 2, try: 4 }]);
    const [job] = await store.take(acme, 1);
    assert.ok(job);
    assert.equal(await store.park({ ...job, token: idOf(77) }), false);
    assert.equal(await store.park(job), true);
    const [row] = await rows();
    assert.deepEqual([row?.state, row?.token, row?.try, row?.lost, row?.seconds], ["parked", null, 4, 2, 0]);

    await add([
      { number: 2, ...parked, at: -5_000, workspace: birch },
      { number: 3, ...parked, form: 2 },
      { number: 4, ...parked, name: "ticket.new" },
      { number: 5, state: "failed" },
    ]);
    assert.deepEqual(await store.wakeParked([]), { woken: 0, passedOver: false });
    assert.deepEqual(await store.wakeParked(["ticket.confirm", "ticket.other"]), { woken: 2, passedOver: false });
    assert.deepEqual(
      (await rows()).map(({ state, seconds }) => [state, seconds]),
      [
        ["waiting", 0],
        ["waiting", -5_000],
        ["parked", 0],
        ["parked", 0],
        ["failed", 0],
      ],
    );
  });

  test(`${engine}: (S) a job that was taken between the search and the lock stays with whoever runs it`, async (t) => {
    const { add, pool, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, ...parked }]);
    let searches = 0;
    await pool.use(async ({ query }) => {
      const slow: typeof query = async (text, values) => {
        const answer = await query(text, values);
        searches += 1;
        if (searches === 1) {
          assert.deepEqual(await store.wakeParked(["ticket.confirm"]), { woken: 1, passedOver: false });
          assert.equal((await store.take(acme, 1)).length, 1);
        }
        return answer;
      };
      const late = tableOf(engine, slow, (work) => work());
      assert.deepEqual(await wakeParked(late, ["ticket.confirm"]), { woken: 0, passedOver: true });
    });
    const [row] = await rows();
    assert.deepEqual([row?.state, row?.try, typeof row?.token], ["running", 1, "string"]);
  });
}
