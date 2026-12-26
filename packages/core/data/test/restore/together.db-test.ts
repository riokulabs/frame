// Many records that come back at once are written together, and one alone as it always was.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import type { Database } from "@unpublished/database";
import type { Field, Model } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import { actingFor, releaseOn } from "../delete/support/acting.ts";
import { heardBy } from "../delete/support/deleting.ts";
import { link, modelOf, text } from "../delete/support/models.ts";
import { acme, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const all = [member("all")];
const toTicket = link("ticket", "ticket", "cascade", true);
const code = { ...text("code"), unique: true } as Field;

async function desk(t: TestContext, model: Model) {
  const rights = model.collections.flatMap(({ name }) =>
    ["read", "delete", "restore"].map((verb) => `${name}.${verb}`),
  );
  const own = { all: defineRole("all", { grants: rights.map((right) => allow(right)) }) };
  const { add, act, rows, others, tables } = await actingFor(t, { model, own });
  let sent: string[] = [];
  const database: Database = {
    ...others,
    transaction: (workspace, work, ...more) =>
      others.transaction(workspace, (session) => work(heardBy(session, (what) => sent.push(what))), ...more),
  };
  const { restore } = releaseOn({ model, own, database, tables, from: 800_000 });
  return {
    ...{ add, rows },
    remove: (id: string) => act(all, "ticket.delete", (data) => data("ticket").delete(id)),
    /** Gives what was sent for it, without the quotes of the server around names. */
    async restore(id: string) {
      sent = [];
      await restore(all, "ticket", id);
      return sent.map((one) => one.replace(/["`]/gu, "").replace(/\$\d+/gu, "?"));
    },
  };
}

test(`${engine}: how much restoring asks does not depend on how many records come back, and one alone is written as before`, async (t) => {
  const { add, remove, restore, rows } = await desk(
    t,
    modelOf({ ticket: [text("title")], task: [code, toTicket, link("next", "task", "unlink")] }),
  );
  /** Each task points to itself. */
  const tree = (ticket: number, count: number) => [
    { collection: "ticket", id: idOf(ticket), values: { title: "Tür" } },
    ...Array.from({ length: count }, (_, index) => {
      const id = idOf(ticket + 1 + index);
      return { collection: "task", id, values: { code: `T${ticket + index}`, ticket: idOf(ticket), next: id } };
    }),
  ];
  await add(acme, [...tree(1000, 0), ...tree(2000, 2), ...tree(3000, 100)]);
  const before = (await rows(acme))["task"]?.map((row) => [row["id"], row["code"], row["ticket_id"], row["next_id"]]);
  for (const ticket of [1000, 2000, 3000]) {
    await remove(idOf(ticket));
  }
  const alone = await restore(idOf(1000));
  const [row = "", folds = "", ...others] = alone.filter((one) =>
    /^insert into (?:ticket|sys_fold1_ticket)/u.test(one),
  );
  assert.deepEqual(others, []);
  const names = "workspace_id, edit_version, id, version, created_at, created_by, updated_at, updated_by, title";
  assert.equal(row, `insert into ticket (${names}) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  assert.match(folds, /^insert into sys_fold1_ticket_\w+ \(workspace_id, id, title\) values \(\?, \?, \?\)$/u);
  const [few, many] = [await restore(idOf(2000)), await restore(idOf(3000))];
  assert.equal(many.length, few.length);
  assert.deepEqual(
    (await rows(acme))["task"]?.map((row) => [row["id"], row["code"], row["ticket_id"], row["next_id"]]),
    before,
  );
});

test(`${engine}: 500 records come back whose texts, and whose values too, are more than one statement takes`, async (t) => {
  const counts = Array.from({ length: 130 }, (_, index) => {
    const name = `count${index}`;
    return { ...text(name), type: "integer" } as Field;
  });
  const body = { owner: "app", id: "fld_body", name: "body", type: "text", required: false } as Field;
  const { add, remove, restore, rows } = await desk(t, modelOf({ ticket: [], task: [toTicket, body, ...counts] }));
  // 499 of 140 columns are 69,860 values, and a server takes 65,535. Of these texts, the long ones have 18 million characters
  // together. Then they end each statement, so only the short ones show the limit of the values.
  const bodies = ["x".repeat(36_000), "short"];
  const tasksOf = (ticket: number, body: string) =>
    Array.from({ length: 499 }, (_, index) => ({
      ...{ collection: "task", id: idOf(1000 * ticket + index) },
      values: { ticket: idOf(ticket), body: `${index} ${body}`, count0: index, count129: -index },
    }));
  const trees = bodies.map((body, index) => tasksOf(index + 1, body));
  await add(acme, [...bodies.map((_, index) => ({ collection: "ticket", id: idOf(index + 1) })), ...trees.flat()]);
  const shown = async () =>
    (await rows(acme))["task"]?.map((row) => [
      ...[row["id"], row["ticket_id"], Number(row["count0"]), row["count1"], Number(row["count129"])],
      ...[String(row["body"]).slice(0, 5), String(row["body"]).length],
    ]);
  const before = await shown();
  for (const [index] of bodies.entries()) {
    await remove(idOf(index + 1));
    assert.equal((await shown())?.length, 499);
    await restore(idOf(index + 1));
    assert.deepEqual(await shown(), before);
  }
});

test(`${engine}: (S) one value among 100 that is taken by now keeps all of them in the trash, and only its field is named`, async (t) => {
  const { add, remove, restore, rows } = await desk(t, modelOf({ ticket: [], task: [code, toTicket] }));
  const task = (id: number, ticket: number, value: string) => ({
    ...{ collection: "task", id: idOf(id), values: { ticket: idOf(ticket), code: value } },
  });
  await add(acme, [
    ...[1, 2].map((id) => ({ collection: "ticket", id: idOf(id) })),
    ...Array.from({ length: 100 }, (_, index) => task(1000 + index, 1, `T${index}`)),
  ]);
  await remove(idOf(1));
  await add(acme, [task(2000, 2, "T57")]);
  const before = await rows(acme);
  await assert.rejects(restore(idOf(1)), (error) => {
    assert.ok(error instanceof DataError);
    const { code: refusal, message, fields } = error;
    assert.deepEqual([refusal, message, fields], ["data.conflict", "Another record has this value already.", ["code"]]);
    return true;
  });
  assert.deepEqual(await rows(acme), before);
});
