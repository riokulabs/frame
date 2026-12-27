// A job is saved in the transaction of the action that enqueued it, so there is never one without the other.
// `actions` may not open a database, so this stands where all of it comes together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, id, job, string } from "@unpublished/contracts";
import type { Database } from "@unpublished/database";
import { appWith, engine, type More, uuid, workspaceId } from "./support/notes-app.ts";

type Jobs = NonNullable<More["jobs"]>;
const field = { required: true, nullable: false, notEmpty: false };
const tell = job("note.tell", { input: { note: id("note", { required: true }) }, run() {} });
const count = job("note.count", { run() {} });
const jobs: Jobs = new Map([
  ["note.tell", { definition: tell, input: { note: { type: "id", settings: {}, ...field } } }],
  ["note.count", { definition: count, input: {} }],
]);
const [ana, note] = [uuid("a1"), uuid("1")];

const jobsIn = (database: Database) =>
  database.read(workspaceId, async (session) => {
    const { build, rows } = session;
    const found = await rows(
      build.selectFrom("sys_job").selectAll().where("workspace_id", "=", workspaceId).orderBy("at").orderBy("id"),
      {
        ...{
          workspace_id: "id",
          id: "id",
          name: "text",
          state: "text",
          at: "datetime",
          first_due: "datetime",
          input: "json",
        },
        ...{ asker: "json", secret: "id", request: "text", chain: "json", token: "id", try: "bigint", lost: "bigint" },
        up_to: "bigint",
        ...{ code: "text", reason: "text", form: "bigint" },
      },
    );
    return { found, now: Date.parse(await session.now()) };
  });

test(`${engine}: a job stands in its row with who asked and the time of the database`, async (t) => {
  // The clock of this process is an hour behind.
  const { run, database } = await appWith(
    t,
    {
      "note.raise": async ({ later }) => {
        later(count, {});
        later(tell, { note }, { after: "2 hours" });
        later(count, {});
      },
    },
    { jobs, now: () => new Date(Date.now() - 3_600_000) },
  );
  assert.equal((await run("note.raise", { member: ana })).ok, true);
  const { found, now } = await jobsIn(database);
  // Two IDs of one millisecond have no order, but the two that are due now stand first.
  const [first, second, third] = found;
  assert.ok(first && second && third && found.length === 3);
  assert.notEqual(first.id, second.id);
  assert.match(String(first.request), /^[0-9a-f]{32}$/);
  const dueAt = Date.parse(String(first.at));
  assert.ok(dueAt <= now && dueAt > now - 60_000, `${first.at}`);
  const inTwoHours = new Date(dueAt + 7_200_000).toISOString();
  const row = (id: unknown, name: string, state: string, at: unknown, input: object) => ({
    ...{
      workspace_id: workspaceId,
      id,
      name,
      state,
      at,
      first_due: at,
      input,
      asker: { kind: "member", member: ana },
      secret: null,
    },
    ...{
      request: first.request,
      chain: null,
      up_to: null,
      token: null,
      try: "0",
      lost: "0",
      code: null,
      reason: null,
      form: "1",
    },
  });
  assert.deepEqual(found, [
    row(first.id, "note.count", "waiting", first.at, {}),
    row(second.id, "note.count", "waiting", first.at, {}),
    row(third.id, "note.tell", "later", inTwoHours, { note }),
  ]);
});

test(`${engine}: an action that fails leaves no job, also one that it called, and one that is tried again leaves one`, async (t) => {
  const code = {
    "note.bad": async ({ later }: ActionContext) => {
      later(count, {});
      throw new Error("It fails after it has enqueued a job.");
    },
    "note.good": async ({ later }: ActionContext) => later(count, {}),
    "note.outer": async ({ run }: ActionContext) => {
      await run("note.good", {});
      throw new Error("It fails after the action that it called.");
    },
  };
  const failing = await appWith(t, code, { jobs });
  for (const name of ["note.bad", "note.outer"]) {
    assert.equal((await failing.run(name)).ok, false);
  }
  assert.deepEqual((await jobsIn(failing.database)).found, []);
  const colliding = await appWith(t, code, { jobs, collisions: 1 });
  assert.equal((await colliding.run("note.good")).ok, true);
  assert.deepEqual([colliding.attempts(), (await jobsIn(colliding.database)).found.length], [2, 1]);
});

test(`${engine}: 100 jobs with inputs of 16,384 bytes are saved with one action`, async (t) => {
  const text = "x".repeat(16_384 - 11);
  const input = { text: { type: "text", settings: { max: 20_000 }, ...field } } as const;
  const longText = job("note.long", { input: { text: string({ required: true }) }, run() {} });
  const long: Jobs = new Map([["note.long", { definition: longText, input }]]);
  const { run, database } = await appWith(
    t,
    {
      "note.raise": async ({ later }) => {
        for (let index = 0; index < 100; index += 1) {
          later(longText, { text });
        }
      },
    },
    { jobs: long },
  );
  assert.equal((await run("note.raise")).ok, true);
  const { found } = await jobsIn(database);
  assert.deepEqual(
    [found.length, found.every(({ input }) => JSON.stringify(input) === JSON.stringify({ text }))],
    [100, true],
  );
});
