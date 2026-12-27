// Jobs in the database on both servers (RFC 43). A test moves the times in the rows and does not wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const [one, two, three, four] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
const token = "019b0000-0000-7000-8000-00000000f001";
const strange = "019b0000-0000-7000-8000-00000000f002";
/** Numbers, each once. */
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
const idsOf = (jobs: readonly { readonly id: string }[]) => jobs.map(({ id }) => id);

for (const engine of engines) {
  test(`${engine}: RFC 43 rule 25: four processes take 2,000 jobs of 20 workspaces, each once`, async (t) => {
    const { add, rows, run } = await prepareJobs(t, engine);
    const workspaceOf = (number: number) => idOf(900_000 + (number % 20));
    await add(upTo(2000).map((number) => ({ number, workspace: workspaceOf(number) })));
    const taken = await Promise.all(upTo(4).map((number) => run("takeAll", workspaceOf(number * 5))));
    assert.deepEqual(taken.flat().toSorted(), upTo(2000).map(idOf));
    assert.ok(taken.filter((ids) => ids.length > 0).length > 1, "one process had all of them, so nothing was shown");
    assert.deepEqual(await rows(), []);
  });

  test(`${engine}: RFC 43 rule 30: a process that is gone loses its jobs, and with the third in a row they fail`, async (t) => {
    const { add, rows, run, move, store, other } = await prepareJobs(t, engine);
    await add([1, 2, 3, 4].map((number) => ({ number, at: number - 10 })));
    assert.deepEqual(await run("takeAndVanish", acme), [one, two, three, four]);
    // What it had not saved yet is as before.
    const states = async () => (await rows()).map((row) => [row.state, row.try, row.lost, row.code]);
    const free = ["waiting", 0, 0, null];
    const held = ["running", 1, 0, null];
    assert.deepEqual(await states(), [held, held, free, free]);
    assert.deepEqual(await store.takeBack(), []);
    const unsaved = await other.take(acme, 4);
    assert.deepEqual(idsOf(unsaved), [three, four]);
    for (const job of unsaved) {
      await other.done(job);
    }

    await move(-1, "state = 'running'");
    const lost = { workspaceId: acme, name: "ticket.confirm" };
    assert.deepEqual(
      (await store.takeBack()).toSorted((a, b) => (a.id < b.id ? -1 : 1)),
      [
        { ...lost, id: one, try: 1, state: "waiting" },
        { ...lost, id: two, try: 1, state: "waiting" },
      ],
    );
    assert.deepEqual(await states(), [
      ["waiting", 1, 1, null],
      ["waiting", 1, 1, null],
    ]);
    assert.deepEqual(
      (await rows()).slice(0, 2).map((row) => [row.token, row.seconds]),
      [
        [null, 0],
        [null, 0],
      ],
    );

    await move(60, `id <> '${one}'`);
    await store.take(acme, 1);
    await move(-1, "state = 'running'");
    await store.takeBack();
    assert.deepEqual((await states())[0], ["waiting", 2, 2, null]);
    await store.take(acme, 1);
    await move(-1, "state = 'running'");
    assert.deepEqual(await store.takeBack(), [{ ...lost, id: one, try: 3, state: "failed" }]);
    assert.deepEqual((await states())[0], ["failed", 3, 3, "job.worker_lost"]);
  });

  test(`${engine}: RFC 43 rules 28 and 32: who comes too late, or from another workspace, writes nothing`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    const running = { state: "running", at: 30, try: 1, lost: 1 };
    await add([
      { number: 1, token, ...running },
      { number: 2, token, ...running },
      { number: 1, token: strange, ...running, workspace: birch },
    ]);
    const before = await rows();
    const late = [
      { workspaceId: acme, id: one, token: strange },
      { workspaceId: birch, id: one, token },
      { workspaceId: birch, id: two, token },
    ];
    for (const job of late) {
      assert.equal(await store.done(job), false);
      assert.equal(await store.fail(job, "job.failed"), false);
      assert.equal(await store.again(job, "job.failed", 0), false);
      assert.equal(await store.putBack(job, 0), false);
      assert.deepEqual(await store.keep([job]), [job]);
    }
    assert.deepEqual(await rows(), before);

    // Beside one that is ours, the others are named, and only ours is kept.
    const ours = { workspaceId: acme, id: one, token };
    assert.deepEqual(await store.keep([...late, ours]), late);
    assert.deepEqual(
      (await rows()).map((row) => row.seconds),
      [60, 30, 30],
    );
    assert.deepEqual(await store.keep([]), []);
  });

  test(`${engine}: RFC 43 rule 28: who says in time that a job still runs keeps it`, async (t) => {
    const { add, rows, move, store, other } = await prepareJobs(t, engine);
    await add([{ number: 1 }]);
    const [job] = await store.take(acme, 1);
    assert.ok(job);
    await move(1, "state = 'running'");
    assert.deepEqual(await store.keep([job]), []);
    assert.deepEqual(await other.takeBack(), []);
    assert.deepEqual(await other.take(acme, 4), []);
    assert.deepEqual(
      (await rows()).map((row) => [row.state, row.seconds, row.token]),
      [["running", 60, job.token]],
    );
    assert.equal(await store.done(job), true);
    assert.deepEqual([await rows(), await store.done(job)], [[], false]);
  });
}
