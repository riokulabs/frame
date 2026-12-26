// How many jobs may follow from one request, over all servers.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Session, stored } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import { writeJobs } from "../../src/save/jobs.ts";
import type { NewJob } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import { access, acme, ana, anaId, birch, catalog, idOf, member, model, now } from "./support/desk.ts";

const never = new AbortController().signal;

async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const { attempt } = makeRecordStore(database, { model, tables, access, catalog });
  let last = 10_000;
  /** A change that makes a ticket and starts so many jobs. `before` runs once the ticket is there. */
  const start = (
    count: number,
    { workspace = acme, chain = true, request = "r", upTo = 0, before = async () => {} } = {},
  ) => {
    const job: NewJob = {
      ...{ name: "ticket.count", input: {}, after: 0, asker: ana, request },
      ...(chain && { chain: { "ticket.count": 2 } }),
      ...(upTo > 0 && { upTo }),
    };
    const work = attempt(
      workspace,
      async ({ begin }) => {
        last += 1000;
        let next = last;
        const newId = () => idOf(next++);
        const save = begin({
          ...{ id: newId(), now, newId, action: "ticket.count", cause: "job", caller: "member:1", member: anaId },
        });
        const { data } = save.part({ name: "ticket.count", by: ana }, [member("writer")]);
        await data("ticket").create({ title: "made" });
        await before();
        await save.end([], Array(count).fill(job));
      },
      never,
    );
    return work.then(
      () => "saved",
      (error: { readonly code?: string }) => error.code,
    );
  };
  const inWorkspace = async ({ build, rows, workspaceId }: Session) => {
    const own = (table: string) => build.selectFrom(table).where("workspace_id", "=", workspaceId);
    const counts = await rows(own("sys_job_count").select(["request", "count"]).orderBy("request"), {
      ...{ request: "text", count: "integer" },
    });
    return {
      counts: counts.map(({ request, count }) => [request, Number(count)]),
      jobs: (await rows(own("sys_job").select("id"), { id: "id" })).length,
      tickets: (await rows(own("ticket").select("id"), { id: "id" })).length,
    };
  };
  const left = (workspace = acme) => database.read(workspace, inWorkspace);
  const setCount = (count: number) =>
    database.transaction(acme, ({ build, run }) => {
      const at = stored("datetime", now);
      return run(build.insertInto("sys_job_count").values({ workspace_id: acme, request: "r", count, at }));
    });
  return { database, attempt, start, left, setCount };
}

test(`${engine}: (S) the 100,000th job of a request is saved, and of one more nothing is, and no other request is counted with it`, async (t) => {
  const { start, left, setCount } = await desk(t);
  await setCount(99_949);
  assert.equal(await start(50), "saved");
  assert.equal(await start(2), "job.too_many");
  assert.deepEqual(await left(), { counts: [["r", 99_999]], jobs: 50, tickets: 1 });
  assert.equal(await start(1), "saved");
  assert.equal(await start(1), "job.too_many");
  assert.deepEqual(await left(), { counts: [["r", 100_000]], jobs: 51, tickets: 2 });
  // Others of the same company, what a request itself starts, and the same number in another company.
  assert.equal(await start(1, { request: "s" }), "saved");
  assert.equal(await start(1, { chain: false }), "saved");
  assert.equal(await start(1, { workspace: birch }), "saved");
  assert.deepEqual(await left(), {
    counts: [
      ["r", 100_000],
      ["s", 1],
    ],
    jobs: 53,
    tickets: 4,
  });
  assert.deepEqual((await left(birch)).counts, [["r", 1]]);
});

test(`${engine}: (S) two changes that are both the first, or go to the limit together, lose no raise and never go over`, {
  timeout: 20_000,
}, async (t) => {
  const { start, left } = await desk(t);
  // Both hold a record of their own before one of them comes to the count.
  const together = (count: number) => {
    const both = Promise.withResolvers<void>();
    let there = 0;
    const before = async () => {
      there += 1;
      if (there === 2) {
        both.resolve();
      }
      await both.promise;
    };
    return Promise.all([1, 2].map(() => start(count, { before })));
  };
  assert.deepEqual(await together(3), ["saved", "saved"]);
  assert.deepEqual(await left(), { counts: [["r", 6]], jobs: 6, tickets: 2 });

  const other = await desk(t);
  await other.setCount(99_990);
  const { start: startThere } = other;
  assert.deepEqual((await Promise.all([1, 2].map(() => startThere(10)))).toSorted(), ["job.too_many", "saved"]);
  assert.deepEqual(await other.left(), { counts: [["r", 100_000]], jobs: 10, tickets: 1 });
});

test(`${engine}: (S) whoever looks for the count just before another change adds it is counted too, and not refused`, async (t) => {
  const { database, start, left } = await desk(t);
  const job: NewJob = {
    ...{ name: "ticket.count", input: {}, after: 0, asker: ana, request: "r" },
    chain: { "ticket.count": 2 },
  };
  // It stands outside, since a transaction begins no other one.
  const isLooking = Promise.withResolvers<void>();
  const other = isLooking.promise.then(() => start(1));
  await database.transaction(acme, (session) => {
    // The raise has found no row. Before the next statement looks for one, the other change is saved.
    const rows: Session["rows"] = async (query, shape) => {
      isLooking.resolve();
      assert.equal(await other, "saved");
      return session.rows(query, shape);
    };
    return writeJobs({ ...session, rows }, () => idOf(1), [job]);
  });
  assert.deepEqual(await left(), { counts: [["r", 2]], jobs: 2, tickets: 1 });
});

test(`${engine}: (S) a number that a job states holds for whatever it starts, also for the first of a request, and for no other job`, async (t) => {
  const { start, left } = await desk(t);
  assert.equal(await start(4, { upTo: 3 }), "job.too_many");
  assert.equal(await start(2, { upTo: 3 }), "saved");
  assert.equal(await start(2, { upTo: 3 }), "job.too_many");
  // Another job of the same request, which states nothing. Both are counted together.
  assert.equal(await start(10), "saved");
  assert.equal(await start(1, { upTo: 3 }), "job.too_many");
  assert.deepEqual(await left(), { counts: [["r", 12]], jobs: 12, tickets: 2 });
});

test(`${engine}: (S) 10,000 jobs are there with an ID each, or none, and a record of another company is not there`, async (t) => {
  const { attempt, start, left } = await desk(t);
  assert.equal(await start(0, { workspace: birch }), "saved");
  const ticket = { collection: "ticket", id: idOf(11_001), readers: [member("writer")] };
  assert.deepEqual(await attempt(birch, (one) => one.missing([ticket]), never), []);
  assert.deepEqual(await attempt(acme, (one) => one.missing([ticket]), never), [0]);
  // More than one statement takes. The last one is there.
  const many = Array.from({ length: 60_001 }, (_, index) => ({ ...ticket, id: idOf(100_000 + index) }));
  const gone = await attempt(birch, (one) => one.missing([...many, ticket]), never);
  assert.deepEqual([gone.length, gone.at(-1)], [60_001, 60_000]);

  const text = "é".repeat(700);
  const job: NewJob = { name: "ticket.count", input: { text }, after: 0, asker: ana, request: "r", chain: { a: 1 } };
  const save = (fails: boolean) =>
    attempt(
      acme,
      async ({ startJobs }) => {
        let next = 20_000;
        await startJobs(Array(10_000).fill(job), () => idOf(next++));
        if (fails) {
          throw new Error("It ends here.");
        }
      },
      never,
    );
  await assert.rejects(save(true));
  assert.deepEqual(await left(), { counts: [], jobs: 0, tickets: 0 });
  await save(false);
  assert.deepEqual(await left(), { counts: [["r", 10_000]], jobs: 10_000, tickets: 0 });
});
