// RFC 24 rules 16 and 56 on a server: what a change of a hidden field tells, and what this release does not know.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { asked, changingDesk, code, conflict, refusedWith, ticket } from "./support/changing.ts";
import { idOf, model } from "./support/desk.ts";

test(`${engine}: (S) RFC 24 rule 16: whoever may not read a field learns nothing from changing it`, async (t) => {
  for (const [secret, now] of [
    ["same", "same"],
    ["other", "other"],
    ["none", null],
  ] as const) {
    const { change, row, entries } = await changingDesk(t, { secret: secret === "same" ? "same" : "before" });
    const blind = asked("editor-without-secret");
    const old = secret === "same" ? "same" : "before";
    assert.deepEqual(await change({ secret: now }, { version: 1 }, blind), { version: 2 }, secret);
    assert.deepEqual(await entries(), [{ version: 2, part: 0, values: { "app.fld_secret": [old, now] } }]);
    const { version, edit_version } = await row();
    assert.deepEqual([version, edit_version], [2, 2]);
    await assert.rejects(change({ title: "b" }, { expectedEditVersion: 1 }, blind), conflict(2, []), secret);
  }
});

test(`${engine}: (S) RFC 24 rule 16: a field that the change itself hides counts as changed too`, async (t) => {
  const { change, entries } = await changingDesk(t, { secret: "x", team: "support" });
  const near = asked("editor-near-support");
  assert.deepEqual(await change({ secret: "x", team: "support" }, { version: 1 }, near), { version: 1 });
  assert.deepEqual(await change({ secret: "x", team: "sales" }, { version: 1 }, near), { version: 2 });
  assert.deepEqual(await entries(), [
    { version: 2, part: 0, values: { "app.fld_secret": ["x", "x"], "app.fld_team": ["support", "sales"] } },
  ]);
});

/** A newer release has added a column to a ticket, and an option to its priority. */
const newer: Model = {
  ...model,
  collections: model.collections.map((one) =>
    one.name === "ticket"
      ? {
          ...one,
          fields: [
            ...one.fields.map((field) =>
              field.type === "enum" ? { ...field, options: [...field.options, "urgent"] } : field,
            ),
            { owner: "app", id: "fld_extra", name: "extra", type: "string", max: 20, required: false, unique: false },
          ],
        }
      : one,
  ),
};

test(`${engine}: RFC 24 rule 56: a column and an option of a newer release stay as they are`, async (t) => {
  const { change, set, row } = await changingDesk(t, {}, newer);
  await set({ extra: "kept", priority: "urgent" });
  await change({ title: "b" }, { version: 1 });
  const { title, extra, priority } = await row();
  assert.deepEqual([title, extra, priority], ["b", "kept", "urgent"]);
});

test(`${engine}: (S) what is not tested yet is refused as a fault, and nothing is saved`, async (t) => {
  const { act, change, set, everything } = await changingDesk(t, { team: "support" });
  const notYet = /cannot do this yet/;
  const event = idOf(6);
  await act({ part: { name: "event.create" }, head: { action: "event.create" } }, ({ create }) =>
    create({ id: event, label: "a" }, "event"),
  );
  let before = await everything();
  // A condition of the right to change, and one of the right to the action on its target.
  await assert.rejects(change({ title: "b" }, { version: 1 }, asked("editor-of-support")), notYet);
  const target = act(code("editor-of-support"), async ({ save, data }) => {
    const askers = code("editor-of-support").bearers ?? [];
    const action = { name: "ticket.raise", askers };
    await save.load([{ collection: "ticket", id: ticket, readers: askers, action }]);
    await data("ticket").update(ticket, { team: "sales" }, { version: 1 });
  });
  await assert.rejects(target, notYet);
  const added = act(code(), ({ data }) => data("event").update(event, { label: "b" }, { version: 1 }));
  await assert.rejects(added, notYet);
  assert.deepEqual(await everything(), before);
  for (const status of ["st_shut", "st_newer"]) {
    await set({ status });
    before = await everything();
    await assert.rejects(change({ title: "b" }, { version: 1 }), notYet, status);
    assert.deepEqual(await everything(), before);
  }
});

test(`${engine}: a change is refused in the order of S-049, and a taken value names its field`, async (t) => {
  const { act, change, everything } = await changingDesk(t);
  await act({ head: { action: "ticket.create" } }, ({ create }) => create({ title: "b", reference: "R1" }));
  const before = await everything();
  const reader = asked("reader");
  const denied = refusedWith("access.denied");
  const notFound = refusedWith("data.not_found");
  const wrong = { title: null, nothing: 1, status: "approved" };
  await assert.rejects(change(wrong, {}, reader), denied);
  await assert.rejects(change(wrong), refusedWith("input.invalid", undefined, ["title", "nothing", "status"]));
  for (const id of [idOf(99), "no ID"]) {
    const call = act(asked(), ({ data }) => data("ticket").update(id, { title: "c" }));
    await assert.rejects(call, notFound, id);
  }
  const blind = asked("editor-without-secret");
  await assert.rejects(change({ team: "x" }, {}, blind), refusedWith("data.version_required"));
  await assert.rejects(
    change({ team: "x" }, { version: 9 }, blind),
    refusedWith("access.field_denied", undefined, ["team"]),
  );
  await assert.rejects(change({ reference: "R1" }, { version: 9 }), conflict(1, []));
  await assert.rejects(
    change({ reference: "R1" }, { version: 1 }),
    refusedWith("data.conflict", undefined, ["reference"]),
  );
  assert.deepEqual(await everything(), before);
});
