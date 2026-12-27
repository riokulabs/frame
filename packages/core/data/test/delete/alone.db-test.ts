// RFC 25 rules 4, 7, 9, 16 and 19: a record that nothing points to goes into the trash, whole.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Seen } from "@unpublished/contracts";
import { keyOf, openDatabase } from "@unpublished/database";
import type { Field, Model } from "@unpublished/schema";
import { remove } from "../../src/delete/delete.ts";
import { DataError } from "../../src/error.ts";
import { collect, writeHistory } from "../../src/history/history.ts";
import { finalsOf } from "../../src/save/finals.ts";
import { locksOf } from "../../src/save/lock.ts";
import { type CommitHead, collectionIn } from "../../src/save/save.ts";
import { sightings } from "../../src/save/versions.ts";
import { changingDesk, later, refusedWith, ticket } from "../save/support/changing.ts";
import { access, acme, ana, anaId, begun, birch, catalog, idOf, member, model, now } from "../save/support/desk.ts";
import { engine, onceOf } from "../support/database.ts";

const once = onceOf(test);

const other = idOf(2);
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
      const { gone } = await remove(own, about, seen);
      await finals.check();
      await writeHistory(session, head, [{ name, by: ana, asked: true }], history.runs());
      return gone.find((one) => one.id === id)?.system["version"];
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

once(`${engine}: (S) S-027.2: a column of a newer release goes along, and no error shows its value`, async (t) => {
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

once(`${engine}: rule 4: a relation that nobody here knows holds it back, and there is no second try`, async (t) => {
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

once(`${engine}: (S) rule 9: the right to delete it, its condition and its restriction`, async (t) => {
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

once(`${engine}: (S) one that is hidden, deleted, of another workspace or nobody's: the same answer`, async (t) => {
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

test(`${engine}: of two deletions at the same moment, one succeeds and one finds nothing`, async (t) => {
  const { removes, rowsOf } = await deletingDesk(t);
  const done = await Promise.allSettled([removes(), removes()]);
  const failed = done.flatMap((one) => (one.status === "rejected" ? [one.reason] : []));
  assert.equal(failed.length, 1);
  assert.ok(failed[0] instanceof DataError && notFound(failed[0]));
  assert.equal((await rowsOf("sys_trash")).length, 1);
});
