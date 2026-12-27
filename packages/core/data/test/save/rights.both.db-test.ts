// RFC 24 rules 5, 8 and 9 and RFC 23 rule 6 on a server: a right holds before a change and after it, and what has to hold
// at the end of an action is asked there once more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { asked, changingDesk, code, refusedWith, ticket } from "./support/changing.ts";
import { idOf, member } from "./support/desk.ts";

const denied = refusedWith("access.denied");
const uncovered = (...fields: string[]) => refusedWith("access.field_denied", undefined, fields);
const seen = { version: 1 };
/** The request asks for `ticket.update` with several roles of one person. */
const by = (...roles: string[]) => ({ ...asked(), bearers: [member(...roles)] });

test(`${engine}: (S) S-025.3: a right has to hold before the change and after it, by one and the same grant`, async (t) => {
  const { act, change, everything, row } = await changingDesk(t, { team: "support" });
  await act({ head: { action: "ticket.create" } }, ({ create }) => create({ title: "b", reference: "R1" }));
  const before = await everything();
  const editor = by("editor-of-support");
  // The taken reference would be `data.conflict`, and is not told.
  await assert.rejects(change({ team: "sales", reference: "R1" }, seen, editor), denied);
  await assert.rejects(change({ team: null }, seen, editor), denied);
  // One grant fits before, the other one after, or only for another ticket.
  await assert.rejects(change({ team: "sales" }, seen, by("editor-of-support", "mover-of-sales")), denied);
  await assert.rejects(change({ title: "c" }, seen, by("mover-of-sales", "reader")), denied);
  // Several who ask: each of them has to be allowed.
  const both = { ...asked(), bearers: [member("editor"), member("editor-of-support")] };
  await assert.rejects(change({ team: "sales" }, seen, both), denied);
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await change({ title: "c", team: "support" }, seen, editor), { version: 2 });
  assert.equal((await row()).title, "c");
});

test(`${engine}: (S) S-025.3: each given field is tested, also with the value that it has`, async (t) => {
  const { act, change, everything, row } = await changingDesk(t, { team: "support", secret: "x" });
  const before = await everything();
  await assert.rejects(change({ secret: "y" }, seen, by("title-of-support")), uncovered("secret"));
  await assert.rejects(change({ secret: "x" }, seen, by("title-of-support")), uncovered("secret"));
  await assert.rejects(change({ title: "b", secret: "y" }, seen, by("title-of-support")), uncovered("secret"));
  await assert.rejects(
    change({ title: "b", secret: "y" }, seen, by("secret-of-support", "reader")),
    uncovered("title"),
  );
  assert.deepEqual(await everything(), before);
  await change({ title: "b", secret: "y" }, seen, by("title-of-support", "secret-of-support"));
  const { title, secret } = await row();
  assert.deepEqual([title, secret], ["b", "y"]);
  // The definition of an action takes the place of the grants, and not of the right to read.
  await act(code("editor-of-support"), ({ data }) => data("ticket").update(ticket, { secret: "z" }, { version: 2 }));
  const blind = act(code("tasker"), ({ data }) => data("ticket").update(ticket, { secret: "a" }, { version: 3 }));
  await assert.rejects(blind, refusedWith("data.not_found"));
});

test(`${engine}: (S) RFC 24 rule 5: whoever takes a record out of their own reach can save that`, async (t) => {
  const { act, row } = await changingDesk(t, { team: "support" });
  const own = { ...code(), bearers: [member("reader-of-support")] };
  await act(own, async ({ save, data }) => {
    assert.deepEqual(await data("ticket").update(ticket, { team: "sales" }, seen), { version: 2 });
    await assert.rejects(data("ticket").get(ticket), refusedWith("data.not_found"));
    // Nothing says that it is still theirs.
    assert.deepEqual(save.changed(own.bearers), []);
  });
  assert.equal((await row()).team, "sales");
});

test(`${engine}: (S) RFC 23 rule 6: the conditions of the right to an action hold for its target at the end too`, async (t) => {
  const { act, row, everything } = await changingDesk(t, { team: "support" });
  /** Runs `ticket.raise` or another action from code on the ticket. */
  const raise = (role: string | string[], values: object, name = "ticket.raise") => {
    const askers = [member(...[role].flat())];
    const acting = { bearers: askers, head: { action: name }, part: { name } };
    return act(acting, async ({ save }) => {
      await save.load([{ collection: "ticket", id: ticket, readers: askers, action: { name, askers } }]);
      const own = save.part({ name, by: { kind: "system", role: "x" } }, askers).data("ticket");
      return Object.keys(values).length === 0 ? undefined : own.update(ticket, { ...values });
    });
  };
  const before = await everything();
  await assert.rejects(raise("editor-of-support", { team: "sales" }), denied);
  // One grant held before, and only another one would hold at the end.
  await assert.rejects(raise(["editor-of-support", "mover-of-sales"], { team: "sales" }), denied);
  await assert.rejects(raise("giver-to-sales", { title: "b" }), denied);
  await assert.rejects(raise("giver-to-sales", {}), denied);
  const stays = (error: unknown) => {
    assert.ok(error instanceof DataError);
    assert.deepEqual([error.code, error.message], ["access.restricted", "A ticket that is called locked stays open."]);
    return true;
  };
  await assert.rejects(raise("worker", { title: "locked" }, "ticket.close"), stays);
  assert.deepEqual(await everything(), before);
  await raise("editor-of-support", { title: "b" });
  await raise("giver-to-sales", { team: "sales" });
  const { title, team } = await row();
  assert.deepEqual([title, team], ["b", "sales"]);
});

test(`${engine}: (S) RFC 24 rule 8: a second change cannot undo what a restriction asked at the first one`, async (t) => {
  const { act, everything } = await changingDesk(t);
  const [kim, lee, task] = [idOf(11), idOf(12), idOf(13)];
  await act({ part: { name: "import" } }, async ({ create }) => {
    await create({ id: kim, name: "Kim" }, "customer");
    await create({ id: lee, name: "blocked" }, "customer");
    return;
  });
  await act({ part: { name: "import" }, bearers: [member("tasker")] }, ({ create }) =>
    create({ id: task, title: "a", customer: kim }, "task"),
  );
  const before = await everything();
  const editor = code("task-editor");
  const stays = refusedWith("access.restricted");
  await assert.rejects(
    act(editor, ({ data }) => data("task").update(task, { customer: lee }, seen)),
    stays,
  );
  const rename = (name: string) =>
    act(editor, async ({ data }) => {
      await data("task").update(task, { title: "b" }, seen);
      await data("customer").update(kim, { name }, seen);
    });
  await assert.rejects(rename("blocked"), stays);
  const makes = act({ ...editor, bearers: [member("tasker", "task-editor")] }, async ({ data }) => {
    await data("task").create({ title: "new", customer: kim });
    await data("customer").update(kim, { name: "blocked" }, seen);
  });
  await assert.rejects(makes, stays);
  assert.deepEqual(await everything(), before);
  await rename("Kim B");
});
