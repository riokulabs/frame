// RFC 24 rules 5, 6, 48 and 57 on a server: a record that is there points to another one only if each who changes it may
// read that.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Seen } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { changingDesk, refusedWith } from "./support/changing.ts";
import { type Acting, begun, birch, idOf, member } from "./support/desk.ts";
import { somebodyElse } from "./support/somebody-else.ts";

const [kim, lee, gone, max, unknown, theirs, task, top] = [11, 12, 13, 14, 15, 16, 17, 18].map(idOf) as [
  ...[string, string, string, string, string],
  ...[string, string, string],
];
const editor = (role: string, name = "task.update"): Acting => ({
  bearers: [member(role)],
  head: { action: name },
  part: { name, ...(name === "task.update" && { asked: true }) },
});
const denied = refusedWith("access.denied");
const notFound = (...fields: string[]) => refusedWith("data.not_found", undefined, fields);

/** Kim in the north with one task, Lee in the south. */
async function desk(t: TestContext) {
  const { act, everything, options, database, tables } = await changingDesk(t);
  const { remove, move } = await somebodyElse(t, options);
  await act({ part: { name: "import" } }, async ({ create }) => {
    await create({ id: kim, name: "Kim", region: "north" }, "customer");
    await create({ id: lee, name: "Lee", region: "south" }, "customer");
    await create({ id: gone, name: "Gone", region: "north" }, "customer");
    await create({ id: max, name: "Max", region: "north" }, "customer");
    return;
  });
  await database.transaction(birch, async (session) => {
    await begun(session, tables).create({ id: theirs, name: "Theirs", region: "north" }, "customer");
  });
  await remove(gone);
  await act({ part: { name: "import" }, bearers: [member("tasker")] }, async ({ create }) => {
    await create({ id: top, title: "top", customer: lee }, "task");
    await create({ id: task, title: "a", customer: kim }, "task");
    return;
  });
  const change = (values: object, acting: Acting, seen: Seen = { version: 1 }, before?: () => Promise<unknown>) =>
    act(acting, async (action, session) => {
      const { data } = before === undefined ? action : meanwhile(session, before, acting);
      return data("task").update(task, { ...values }, seen);
    });
  /** Calls `before` just before the row is written. */
  const meanwhile = (session: Session, before: () => Promise<unknown>, acting: Acting) =>
    begun(
      {
        ...session,
        async run(query) {
          await before();
          return session.run(query);
        },
      },
      tables,
      acting,
    );
  const row = async () => {
    const { task: rows = [] } = await everything();
    const found = (rows as Record<string, unknown>[]).find(({ id }) => id === task);
    return [found?.version, found?.customer_id, found?.helper_id, found?.parent_id];
  };
  return { change, move, remove, everything, row };
}

test(`${engine}: (S) a customer who is hidden, deleted, unknown or of another workspace gives one answer`, async (t) => {
  const { change, everything, move, row } = await desk(t);
  const before = await everything();
  for (const acting of [editor("task-editor-in-north"), editor("task-editor-in-north", "ticket.raise")]) {
    for (const id of [lee, gone, unknown, theirs]) {
      await assert.rejects(change({ customer: id }, acting), notFound("customer"), id);
      await assert.rejects(change({ customer: kim, helper: id }, acting), notFound("helper"), id);
    }
  }
  assert.deepEqual(await everything(), before);
  await move(kim, "south");
  // It stays as it was, but whoever names it has to be allowed to read it.
  await assert.rejects(change({ customer: kim }, editor("task-editor-in-north")), notFound("customer"));
  assert.deepEqual((await row())[1], kim);
});

test(`${engine}: (S) RFC 24 rule 48: a customer who is deleted between the look and the row gives it too`, async (t) => {
  const { change, remove, row } = await desk(t);
  const answer = change({ customer: max }, editor("task-editor"), { version: 1 }, () => remove(max));
  await assert.rejects(answer, notFound("customer"));
  assert.deepEqual(await row(), [1, kim, null, null]);
});

test(`${engine}: (S) RFC 24 rule 57: what somebody got for a hidden customer changes nothing, and says nothing`, async (t) => {
  const { change, move, everything, row } = await desk(t);
  await move(kim, "south");
  const before = await everything();
  const hidden = { unavailable: true };
  for (const acting of [editor("task-editor-in-north"), editor("task-editor-in-north", "ticket.raise")]) {
    assert.deepEqual(await change({ customer: hidden, helper: hidden }, acting), { version: 1 });
  }
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await change({ customer: hidden, title: "b" }, editor("task-editor-in-north")), { version: 2 });
  assert.deepEqual(await row(), [2, kim, null, null]);
  const { changes = [] } = await everything();
  const written = changes.filter(({ record, kind }) => record === task && kind === "update");
  assert.deepEqual(
    written.map(({ values }) => values),
    [{ "app.fld_title": ["a", "b"] }],
  );
});

test(`${engine}: a record that came with \`include\` is no link: it is refused by its name, and the link stays`, async (t) => {
  const { change, everything } = await desk(t);
  const before = await everything();
  const whole = { id: kim, version: 1, name: "Kim" };
  for (const acting of [editor("task-editor"), editor("task-editor", "ticket.raise")]) {
    await assert.rejects(
      change({ customer: whole, title: "b" }, acting),
      refusedWith("input.invalid", undefined, ["customer"]),
    );
  }
  assert.deepEqual(await everything(), before);
});

test(`${engine}: (S) RFC 24 rule 6: a right that goes by the customer holds for the old one and for the new one`, async (t) => {
  const { change, everything, move, row } = await desk(t);
  const acting = editor("task-editor-for-north");
  const before = await everything();
  await assert.rejects(change({ customer: lee }, acting), denied);
  await move(kim, "south");
  await move(lee, "north");
  await assert.rejects(change({ customer: lee }, acting), denied);
  await move(kim, "north");
  await move(lee, "south");
  assert.deepEqual(await everything(), before);
  await move(lee, "north");
  assert.deepEqual(await change({ customer: lee, helper: kim, parent: task }, acting), { version: 2 });
  assert.deepEqual(await row(), [2, lee, kim, task]);
  assert.deepEqual(await change({ helper: null, parent: top }, acting, { version: 2 }), { version: 3 });
  assert.deepEqual(await row(), [3, lee, null, top]);
});

test(`${engine}: RFC 24 rule 6: a record that comes to point to itself is asked with the fields that it has`, async (t) => {
  const { change, row } = await desk(t);
  const all = editor("task-editor");
  const below = editor("task-editor-below-top");
  await change({ parent: top }, all);
  await assert.rejects(change({ parent: task }, below, { version: 2 }), denied);
  await change({ title: "top" }, all, { version: 2 });
  await change({ parent: task }, below, { version: 3 });
  await assert.rejects(change({ title: "b" }, below, { version: 4 }), denied);
  assert.deepEqual(await row(), [4, kim, null, task]);
});
