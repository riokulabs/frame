// The row of a job goes in the transaction of what the job changes.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Session, stored } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import type { Attempt, JobInTry } from "../../src/save/save.ts";
import { access, acme, ana, anaId, birch, catalog, commitId, idOf, member, model, now } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const [held, waiting] = [idOf(701), idOf(702)];
const [token, older] = [idOf(801), idOf(802)];
const never = new AbortController().signal;

async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const { attempt } = makeRecordStore(database, { model, tables, access, catalog });
  const add = (workspaceId: string, id: string, state: string, by: string | null) =>
    database.transaction(workspaceId, ({ build, run }) => {
      const at = stored("datetime", now);
      return run(
        build.insertInto("sys_job").values({
          ...{ workspace_id: workspaceId, id, name: "ticket.count", state, at, first_due: at, token: by },
          ...{ input: stored("json", {}), asker: stored("json", {}), request: "r", try: 1, lost: 0, form: 1 },
        }),
      );
    });
  await add(acme, held, "running", token);
  await add(acme, waiting, "waiting", null);
  await add(birch, held, "running", token);
  const rowsOf = async ({ build, rows, workspaceId }: Session) => {
    const jobs = build.selectFrom("sys_job").select("id").where("workspace_id", "=", workspaceId).orderBy("id");
    const tickets = build.selectFrom("ticket").select("title").where("workspace_id", "=", workspaceId);
    return [
      (await rows(jobs, { id: "id" })).map(({ id }) => id),
      (await rows(tickets, { title: "text" })).map(({ title }) => title),
    ];
  };
  const left = async () => [await database.read(acme, rowsOf), await database.read(birch, rowsOf)];
  return { attempt, left };
}
/** A change of a job, that ends it first. */
async function change({ begin, endJob }: Attempt, job: JobInTry) {
  if (!(await endJob(job))) {
    return false;
  }
  let next = 100;
  const save = begin({
    ...{ id: commitId, now, newId: () => idOf(next++), action: "ticket.count", cause: "job" },
    ...{ caller: "member:1", member: anaId },
  });
  await save
    .part({ name: "ticket.count", by: ana }, [member("writer")])
    .data("ticket")
    .create({ title: "counted" });
  await save.end([]);
  return true;
}

test(`${engine}: (S) only the try that has the job ends it, once, in its own company, and all of it is undone together`, async (t) => {
  const { attempt, left } = await desk(t);
  const before = [
    [[held, waiting], []],
    [[held], []],
  ];
  const strange: readonly (readonly [workspace: string, job: JobInTry])[] = [
    [acme, { id: held, token: older }],
    [acme, { id: waiting, token }],
    [acme, { id: idOf(703), token }],
  ];
  for (const [workspace, job] of strange) {
    assert.equal(await attempt(workspace, (given) => change(given, job), never), false);
  }
  const thrown = new Error("after the change");
  const failing = async (given: Attempt) => {
    assert.equal(await change(given, { id: held, token }), true);
    throw thrown;
  };
  await assert.rejects(attempt(acme, failing, never), (error) => error === thrown);
  assert.deepEqual(await left(), before);
  const both = await Promise.all([1, 2].map(() => attempt(acme, (given) => change(given, { id: held, token }), never)));
  assert.deepEqual(both.toSorted(), [false, true]);
  assert.deepEqual(await left(), [
    [[waiting], ["counted"]],
    [[held], []],
  ]);
});
