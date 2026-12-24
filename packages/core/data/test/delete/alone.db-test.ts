// RFC 25 rules 4, 7, 9, 16 and 19: a record that nothing points to goes into the trash, whole. No code can do it yet.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Seen } from "@unpublished/contracts";
import { keyOf, openDatabase } from "@unpublished/database";
import type { Field, Model } from "@unpublished/schema";
import { remove } from "../../src/delete/delete.ts";
import { DataError } from "../../src/error.ts";
import { makeFinder } from "../../src/find/find.ts";
import { collect, writeHistory } from "../../src/history/history.ts";
import { finalsOf } from "../../src/save/finals.ts";
import { locksOf } from "../../src/save/lock.ts";
import { type CommitHead, collectionIn } from "../../src/save/save.ts";
import { sightings } from "../../src/save/versions.ts";
import { changingDesk, conflict, later, refusedWith, ticket } from "../save/support/changing.ts";
import { access, acme, ana, anaId, begun, birch, catalog, idOf, member, model, now } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const other = idOf(2);
/** The ID of the first commit that deletes something. */
const deletion = idOf(800);
interface What {
  readonly role?: string;
  readonly collection?: string;
  readonly id?: string;
  readonly seen?: Seen;
}

/** `newer` is the model of the tables. Whoever deletes knows only the usual one, also the names of its constraints. */
async function deletingDesk(t: TestContext, first: object = {}, newer: Model = model) {
  const desk = await changingDesk(t, first, newer);
  const { tables, options } = desk;
  const database = await openDatabase({ ...options, keyOf: keyOf(tables) });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  let calls = 0;
  let tries = 0;
  const removes = ({ role = "deleter", collection = "ticket", id = ticket, seen = {} }: What = {}) => {
    const name = `${collection}.delete`;
    const head: CommitHead = {
      ...{
        id: idOf(800 + calls++),
        now: later,
        newId: () => assert.fail("No ID is needed."),
        action: name,
        cause: "request",
      },
      ...{ caller: "member:1", member: anaId },
    };
    return database.transaction(acme, async (session) => {
      tries += 1;
      const place = { model, tables, access, catalog, session };
      const [history, finals, sights] = [collect(), finalsOf(place), sightings()];
      const own = { ...place, head, history, finals, seen: sights, locks: sights.noting(locksOf(place)) };
      const part = { name, place: 0, asked: true };
      const about = { collection: collectionIn(model, collection), part, bearers: [member(role)], id };
      const version = await remove(own, about, seen);
      await finals.check();
      await writeHistory(session, head, [{ name, by: ana, asked: true }], history.runs());
      return version;
    });
  };
  const add = (values: object, name = "ticket", role = "writer") =>
    desk.act({ bearers: [member(role)], head: { action: `${name}.create`, now } }, ({ create }) =>
      create(values, name),
    );
  /** Refused, and every row is as before. */
  const refuses = async (what: What, expected: (error: unknown) => boolean, why?: string) => {
    const before = await desk.everything();
    await assert.rejects(removes(what), expected, why);
    assert.deepEqual(await desk.everything(), before, why);
  };
  const rowsOf = async (table: string) => ((await desk.everything())[table] ?? []) as Record<string, unknown>[];
  return { ...desk, removes, refuses, add, rowsOf, tries: () => tries };
}

/** The usual model with one more field in a collection, as a newer release has it. */
const withField = (name: string, field: Field): Model => ({
  ...model,
  collections: model.collections.map((one) => (one.name === name ? { ...one, fields: [...one.fields, field] } : one)),
});
const loose = { required: false, unique: false } as const;
const withExtra = withField("ticket", {
  ...{ owner: "app", id: "fld_extra", name: "extra", type: "string", max: 20, ...loose },
});
const notFound = refusedWith("data.not_found");
const denied = refusedWith("access.denied");

test(`${engine}: rules 16, 17 and 19: all of it stands in the trash, and its history has one more entry`, async (t) => {
  const { removes, everything, rowsOf, entries } = await deletingDesk(t, { reference: "R1", secret: "x" });
  assert.equal(await removes(), 2);
  assert.deepEqual(await rowsOf("sys_trash"), [
    {
      ...{ workspace_id: acme, record: ticket, collection: "app.col_ticket", deletion, along_with: null },
      ...{ at: later, version: 2, columns: null, form: 1 },
      values: {
        ...{ createdAt: now, createdBy: anaId, updatedAt: now, updatedBy: anaId },
        ...{ "app.fld_title": "a", "app.fld_priority": "normal", "app.fld_reference": "R1", "app.fld_team": null },
        ...{ "app.fld_secret": "x", "app.fld_status": "st_new", "app.fld_customer": null },
      },
    },
  ]);
  const all = await everything();
  assert.deepEqual(
    Object.keys(all).filter((name) => name === "ticket" || name.startsWith("sys_fold")),
    [],
  );
  assert.deepEqual(
    (await rowsOf("sys_record")).map(({ id, state }) => [id, state]),
    [[ticket, "deleted"]],
  );
  assert.deepEqual(await entries(), [{ version: 2, part: 0, values: undefined }]);
  const last = (await rowsOf("changes")).at(-1);
  assert.deepEqual([last?.kind, last?.commit, last?.fields], ["delete", deletion, {}]);
});

test(`${engine}: rule 16: a value of each type stands in the trash as a reader gets it`, async (t) => {
  const { removes, add, rowsOf } = await deletingDesk(t);
  const values = {
    ...{ body: "It burns.", count: 3, large: "9007199254740993", rate: "1.50", share: 0.5, urgent: false },
    ...{ day: "2026-12-24", clock: "10:30:00", due: now, fee: { amount: "2.5000", currency: "EUR" } },
    ...{ shift: { start: now, end: null }, visit: { local: "2026-12-24T10:30:00", zone: "Europe/Berlin" } },
  };
  await add({ id: other, ...values }, "sample");
  await removes({ collection: "sample", id: other });
  const [row] = await rowsOf("sys_trash");
  const kept = Object.entries(Object(row?.values)).filter(([name]) => name.startsWith("app."));
  assert.deepEqual(Object.fromEntries(kept.map(([name, value]) => [name.replace("app.fld_", ""), value])), values);
});

test(`${engine}: (S) S-027.2: a column of a newer release goes along, and no error shows its value`, async (t) => {
  const { removes, set, rowsOf } = await deletingDesk(t, {}, withExtra);
  await set({ extra: "s3cret", status: "st_shut" });
  const error = await removes().catch((thrown: unknown) => thrown);
  assert.ok(refusedWith("data.locked")(error));
  assert.ok(!inspect(error, { depth: null, showHidden: true }).includes("s3cret"));
  await set({ status: "st_new" });
  await removes();
  const [row] = await rowsOf("sys_trash");
  assert.deepEqual(row?.columns, { extra: "s3cret" });
  assert.ok(!JSON.stringify(row?.values).includes("s3cret"));
});

test(`${engine}: S-027.2: an empty column of a newer release leaves nothing in the trash`, async (t) => {
  const { removes, rowsOf } = await deletingDesk(t, {}, withExtra);
  await removes();
  assert.equal((await rowsOf("sys_trash"))[0]?.columns, null);
});

test(`${engine}: rule 4: a relation that nobody here knows holds it back, and there is no second try`, async (t) => {
  const pointing: Field = {
    ...{ owner: "app", id: "fld_about", name: "about", type: "relation", target: { owner: "app", id: "col_ticket" } },
    ...{ global: false, onDelete: "cascade", ...loose },
  };
  const { database, add, refuses, tries } = await deletingDesk(t, {}, withField("note", pointing));
  await add({ id: other }, "note");
  await database.transaction(acme, ({ build, run }) =>
    run(build.updateTable("note").set({ about_id: ticket }).where("workspace_id", "=", acme).where("id", "=", other)),
  );
  await refuses({}, refusedWith("migration.release_too_old"));
  assert.equal(tries(), 1);
});

test(`${engine}: S-049.3: what points to it holds it back, and the error names only the collection`, async (t) => {
  const { add, refuses, removes } = await deletingDesk(t);
  const kim = idOf(3);
  await add({ id: kim, name: "Kim" }, "customer");
  await add({ id: other, title: "b", customer: kim }, "task", "tasker");
  const inUse = (error: unknown) =>
    refusedWith("data.in_use")(error) && (error as Error).message === "A record of task points to this one.";
  await refuses({ collection: "customer", id: kim }, inUse);
  // Whoever may not delete it hears nothing of that (rule 15).
  await refuses({ collection: "customer", id: kim, role: "task-editor" }, denied);
  await removes({ collection: "task", id: other });
  assert.equal(await removes({ collection: "customer", id: kim }), 2);
});

test(`${engine}: S-049.3: no list or count has it, and its unique value is free, but not its ID`, async (t) => {
  const { removes, add, database, tables } = await deletingDesk(t, { reference: "R1" });
  await add({ id: other, title: "b" });
  await removes();
  const finder = makeFinder({ model, tables, access });
  const asking = { asker: ana, bearers: [member("reader")], now: later, zone: "UTC" };
  const page = await finder.find(database, acme, { from: "ticket", select: ["title"], count: "exact" }, asking);
  assert.deepEqual([page.records.map(({ id }) => id), page.count], [[other], { count: 1, more: false }]);
  await assert.rejects(add({ id: ticket, title: "c" }), refusedWith("data.conflict", undefined, ["id"]));
  await add({ title: "c", reference: "R1" });
});

test(`${engine}: rule 7: deleting needs no version, and one that is sent counts`, async (t) => {
  const { change, removes, refuses } = await deletingDesk(t);
  await change({ title: "b", secret: "x" }, { version: 1 });
  // Who deletes may read the title, and not the secret.
  await refuses({ seen: { version: 1 } }, conflict(2, ["title"]));
  await refuses({ seen: { expectedEditVersion: 1 } }, conflict(2, ["title"]));
  assert.equal(await removes({ seen: { version: 2 } }), 3);
});

test(`${engine}: (S) rule 9: the right to delete it, its condition and its restriction`, async (t) => {
  const { set, refuses, removes } = await deletingDesk(t);
  await refuses({ role: "reader" }, denied);
  await refuses({ role: "deleter-of-support" }, denied);
  // The right comes before the state and the version.
  await set({ status: "st_shut" });
  await refuses({ role: "deleter-of-support", seen: { version: 9 } }, denied);
  await set({ status: "st_new", team: "support", title: "kept" });
  await refuses({ role: "deleter-of-support" }, refusedWith("access.restricted"));
  await set({ title: "a" });
  assert.equal(await removes({ role: "deleter-of-support" }), 2);
});

test(`${engine}: (S) one that is hidden, deleted, of another workspace or nobody's: the same answer`, async (t) => {
  const { database, tables, add, set, removes, everything } = await deletingDesk(t);
  const [theirs, gone] = [idOf(9), idOf(5)];
  await database.transaction(birch, (session) => begun(session, tables).create({ id: theirs, title: "theirs" }));
  await add({ id: gone, title: "gone" });
  await removes({ id: gone });
  const role = "deleter-in-support";
  const answers: string[] = [];
  const same = (error: unknown) => {
    assert.ok(notFound(error));
    const { name, message, code, fields, current } = error as DataError;
    answers.push(inspect({ name, message, code, fields, current, own: Object.keys(error as object) }));
    return true;
  };
  for (const status of ["st_new", "st_shut", "st_newer"]) {
    await set({ status });
    const before = await everything();
    for (const id of [ticket, theirs, gone, idOf(99), "no ID"]) {
      for (const seen of [{}, { version: 1 }, { version: 9 }]) {
        await assert.rejects(removes({ role, id, seen }), same, `${id} ${status} ${JSON.stringify(seen)}`);
      }
    }
    assert.deepEqual(await everything(), before, status);
  }
  assert.equal(answers.length, 45);
  assert.equal(new Set(answers).size, 1);
});

test(`${engine}: RFC 24 rule 18: a state that locks it or that nobody here knows, and append-only`, async (t) => {
  const { set, add, refuses } = await deletingDesk(t);
  await set({ status: "st_shut" });
  await refuses({}, refusedWith("data.locked"));
  await refuses({ seen: { version: 9 } }, refusedWith("data.locked"), "it comes before the version");
  await set({ status: "st_newer" });
  await refuses({}, refusedWith("migration.unknown_state"));
  await add({ id: other, label: "a" }, "event");
  await refuses({ collection: "event", id: other }, refusedWith("data.append_only"));
});

test(`${engine}: of two deletions at the same moment, one succeeds and one finds nothing`, async (t) => {
  const { removes, rowsOf } = await deletingDesk(t);
  const done = await Promise.allSettled([removes(), removes()]);
  const failed = done.flatMap((one) => (one.status === "rejected" ? [one.reason] : []));
  assert.equal(failed.length, 1);
  assert.ok(failed[0] instanceof DataError && notFound(failed[0]));
  assert.equal((await rowsOf("sys_trash")).length, 1);
});

test(`${engine}: (S) until its rights are tested, no code has a way to delete`, async (t) => {
  const { act } = await deletingDesk(t);
  await act({}, async ({ data, save }) => {
    assert.ok(!("delete" in data("ticket")));
    assert.ok(!("delete" in save.part({ name: "ticket.delete", by: ana, asked: true }, [member("deleter")])));
  });
});
