// Restoring while the trash empties itself: a deletion is back with all that it had, or gone (RFC 25 rules 21 and 44).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import { type Database, startNightlyWork, stored } from "@unpublished/database";
import { actingFor } from "../delete/support/acting.ts";
import { link, modelOf, text } from "../delete/support/models.ts";
import { acme, idOf, member } from "../save/support/desk.ts";
import { engine, onceOf } from "../support/database.ts";

const once = onceOf(test);

/** A task goes along with its ticket, and a note loses its link. */
const model = modelOf({
  ticket: [text("title")],
  task: [text("title"), link("ticket", "ticket", "cascade")],
  note: [text("title"), link("ticket", "ticket", "unlink")],
});
const rights = model.collections.flatMap(({ name }) =>
  ["create", "read", "update", "delete", "restore"].map((verb) => allow(`${name}.${verb}`)),
);
const ofA = allow("ticket.read", {
  where: ({ record }: { record: { title: { eq(value: string): unknown } } }) => record.title.eq("a"),
  history: true,
} as never);
const own = { all: defineRole("all", { grants: rights }), "of-a": defineRole("of-a", { grants: [ofA] }) };
const all = [member("all")];
const [ticket, first, second, note] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
const notFound = { code: "data.not_found" };

/** One night to its end. In this small database, other work of the night can fail: then it asks when to try again. */
async function night(database: Database): Promise<void> {
  const over = Promise.withResolvers<number>();
  const next = () => {
    over.resolve(0);
    return 3_600_000;
  };
  const failed: string[] = [];
  const work = startNightlyWork(
    database,
    (problem) => failed.push("work" in problem ? problem.work : "waiting"),
    undefined,
    {
      ...{ pausesMs: [], patienceMs: 0, sayMs: 0, untilNextMs: next },
      get againMs() {
        return next();
      },
    },
  );
  await over.promise;
  await work.stop();
  assert.ok(!failed.includes("old_trash"), failed.join());
}

async function deleted(t: TestContext) {
  const desk = await actingFor(t, { model, own });
  const { add, act, others } = desk;
  await add(acme, [
    { collection: "ticket", id: ticket, values: { title: "a" } },
    ...[first, second].map((id) => ({ collection: "task", id, values: { title: "t", ticket } })),
    { collection: "note", id: note, values: { title: "n", ticket } },
  ]);
  const before = await desk.rows(acme);
  await act(all, "ticket.delete", (data) => data("ticket").delete(ticket));
  /** By the clock of the database, this was 30 days and two hours ago. That of the app is far behind. */
  const at = stored("datetime", new Date(Date.now() - (30 * 24 + 2) * 3_600_000).toISOString());
  await others.transaction(acme, ({ build, run }) =>
    run(build.updateTable("sys_trash").set({ at }).where("workspace_id", "=", acme)),
  );
  const idsIn = async (table: string) =>
    ((await desk.rows(acme))[table] ?? []).map((row) => row["id"] ?? row["record"]);
  return { ...desk, before, idsIn };
}

test(`${engine}: (S) while somebody restores, nothing of the deletion goes, and all of it comes back`, async (t) => {
  const { step, others, rows, before, idsIn } = await deleted(t);
  const [isBack, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const restoring = step(all, "ticket.restore", async (part) => {
    await part.restore("ticket", ticket);
    isBack.resolve();
    await goOn.promise;
  });
  await isBack.promise;
  await night(others);
  goOn.resolve();
  await restoring;
  const linkOf = (all: Awaited<ReturnType<typeof rows>>) =>
    ["task", "note"].map((name) => all[name]?.map((row) => row["ticket_id"]));
  assert.deepEqual(linkOf(await rows(acme)), linkOf(before));
  await night(others);
  assert.deepEqual(
    [await idsIn("ticket"), await idsIn("task"), await idsIn("note")],
    [[ticket], [first, second], [note]],
  );
  const left = await rows(acme);
  assert.deepEqual([left["sys_trash"], left["sys_trash_link"]], [undefined, undefined]);
});

once(
  `${engine}: (S) a deletion that was restored in part goes without that part, and leaves no link behind`,
  async (t) => {
    const { restore, others, rows, idsIn } = await deleted(t);
    await restore(all, "task", first);
    await night(others);
    const left = await rows(acme);
    assert.deepEqual(
      [await idsIn("ticket"), await idsIn("task"), left["task"]?.[0]?.["ticket_id"]],
      [[], [first], null],
    );
    assert.deepEqual([left["sys_trash"], left["sys_trash_link"]], [undefined, undefined]);
    const states = (left["sys_record"] ?? []).map((row) => [row["id"], row["state"], row["ended_at"]]);
    assert.deepEqual(states, [
      ...[
        [ticket, "gone", "2026-12-24T08:00:00.000Z"],
        [first, "live", null],
      ],
      ...[
        [second, "gone", "2026-12-24T08:00:00.000Z"],
        [note, "live", null],
      ],
    ]);
  },
);

once(
  `${engine}: (S) what is gone cannot be restored, keeps its ID, and shows its past only to who may read all`,
  async (t) => {
    const { restore, look, act, others, rows, idsIn } = await deleted(t);
    await night(others);
    const after = await rows(acme);
    assert.deepEqual(
      [after["sys_trash"], after["sys_trash_link"], await idsIn("note")],
      [undefined, undefined, [note]],
    );
    await assert.rejects(restore(all, "ticket", ticket), notFound);
    await assert.rejects(
      act(all, "ticket.create", (data) => data("ticket").create({ id: ticket, title: "again" })),
      (error: { readonly code?: string }) => error.code !== undefined,
    );
    assert.deepEqual(await idsIn("ticket"), []);
    assert.equal((await look(all, "ticket", ticket)).entries[0]?.kind, "delete");
    await assert.rejects(look([member("of-a")], "ticket", ticket), notFound);
  },
);
