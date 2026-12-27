// How many jobs may follow from one request, over all servers.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Session, stored } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import type { NewJob } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import { access, acme, ana, anaId, catalog, idOf, member, model, now } from "./support/desk.ts";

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
