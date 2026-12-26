// What code hears that deletes a record: it is gone at once, and nobody deletes what changed after they read it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, type DataAccess, defineRole } from "@unpublished/contracts";
import { DataError } from "../../src/error.ts";
import { acme, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { actingFor } from "./support/acting.ts";
import { link, modelOf, text } from "./support/models.ts";

const model = modelOf({
  ticket: [text("title")],
  task: [text("title"), link("ticket", "ticket", "cascade", true)],
});
const rights = ["delete", "read", "update"].flatMap((verb) => [`ticket.${verb}`, `task.${verb}`]);
const world = {
  ...{ model, own: { all: defineRole("all", { grants: rights.map((right) => allow(right)) }) } },
  actions: { "ticket.sweep": ["ticket", "task"] },
};
const [all, sweep] = [[member("all")], "ticket.sweep"] as const;
const refusedWith = (code: string) => (error: unknown) => error instanceof DataError && error.code === code;
const [conflict, notFound] = [refusedWith("data.version_conflict"), refusedWith("data.not_found")];

test(`${engine}: S-049.3: a deleted record is gone for the same action, and an error brings all of it back`, async (t) => {
  const { act, add, rows } = await actingFor(t, world);
  const [ticket, task] = [idOf(1), idOf(2)];
  await add(acme, [
    { collection: "ticket", id: ticket, values: { title: "a" } },
    { collection: "task", id: task, values: { ticket } },
  ]);
  const before = await rows(acme);
  const deleting = async (data: DataAccess) => {
    await assert.rejects(data("ticket").delete(ticket, { version: 9 }), conflict);
    await data("ticket").update(ticket, { title: "b" }, { version: 1 });
    const { ticket: changed } = await data("task").get(task, { include: { ticket: { select: ["title"] } } });
    assert.deepEqual(changed, { id: ticket, version: 2, title: "b" });
    await data("task").update(task, { title: "b" }, { version: 1 });
    // The version after its own change fits.
    await data("ticket").delete(ticket, { version: 2 });
    for (const [name, id] of [
      ["ticket", ticket],
      ["task", task],
    ] as const) {
      const records = data(name);
      await assert.rejects(records.get(id), notFound);
      await assert.rejects(records.update(id, { title: "c" }, { version: 3 }), notFound);
      await assert.rejects(records.delete(id), notFound);
      assert.deepEqual([(await records.find({})).records, await records.count()], [[], 0]);
    }
  };
  const failing = async (data: DataAccess) => {
    await deleting(data);
    throw new Error("later");
  };
  await assert.rejects(act(all, sweep, failing), /later/);
  assert.deepEqual(await rows(acme), before);
  await act(all, sweep, deleting);
  const after = await rows(acme);
  assert.deepEqual(
    after["sys_trash"]?.map(({ record, version }) => [record, version]),
    [
      [ticket, 3],
      [task, 3],
    ],
  );
});

const everyOne = async (data: DataAccess, work: (id: string) => Promise<unknown> = async () => {}) => {
  for await (const { id } of data("ticket").each({ sort: ["title"] })) {
    await work(id);
  }
};
type Reading = (data: DataAccess, id: string) => Promise<unknown>;
const readings: Readonly<Record<string, Reading>> = {
  get: (data, id) => data("ticket").get(id),
  find: (data) => data("ticket").find({}),
  findOne: (data) => data("ticket").findOne({ title: "a" }),
  each: (data) => everyOne(data),
  include: (data) => data("task").find({ include: { ticket: {} } }),
  "get with include": (data, id) => data("task").get(idOf(1000 + Number(id.slice(-12))), { include: { ticket: true } }),
};

test(`${engine}: (S) S-049.3: a record that somebody else changed after the action read it stays`, async (t) => {
  const { act, add, theirs, rows } = await actingFor(t, world);
  let last = 0;
  /** A ticket with a task. No other one is there at that time. */
  const ticketFor = async (work: (data: DataAccess, inner: DataAccess, id: string) => Promise<unknown>) => {
    last += 1;
    const id = idOf(last);
    await add(acme, [
      { collection: "ticket", id, values: { title: "a" } },
      { collection: "task", id: idOf(1000 + last), values: { ticket: id } },
    ]);
    const outcome = await act(all, sweep, (data, inner) => work(data, inner, id)).then(
      () => "deleted",
      (error: unknown) => (conflict(error) ? "refused" : assert.fail(String(error))),
    );
    const left = (await rows(acme))["ticket"]?.map(({ title, version }) => [title, version]);
    if (left !== undefined) {
      await act(all, "ticket.delete", (data) => data("ticket").delete(id));
    }
    return [outcome, left];
  };
  const kept = ["refused", [["theirs", 2]]];
  const gone = ["deleted", undefined];
  for (const [name, read] of Object.entries(readings)) {
    const answer = await ticketFor(async (data, _, id) => {
      await read(data, id);
      await theirs(id);
      await data("ticket").delete(id);
    });
    assert.deepEqual(answer, kept, name);
  }
  const parts: readonly (readonly [what: string, expected: unknown, work: Parameters<typeof ticketFor>[0]])[] = [
    [
      "read here, deleted in a called action",
      kept,
      async (data, inner, id) => {
        await data("ticket").get(id);
        await theirs(id);
        await inner("ticket").delete(id);
      },
    ],
    [
      "read in a called action, deleted here",
      kept,
      async (data, inner, id) => {
        await inner("ticket").get(id);
        await theirs(id);
        await data("ticket").delete(id);
      },
    ],
    [
      "only one of the two read it again",
      kept,
      async (data, inner, id) => {
        await data("ticket").get(id);
        await theirs(id);
        await inner("ticket").get(id);
        await inner("ticket").delete(id);
      },
    ],
    [
      "read again",
      gone,
      async (data, _, id) => {
        await data("ticket").get(id);
        await theirs(id);
        await data("ticket").get(id);
        await data("ticket").delete(id);
      },
    ],
    [
      "nobody read it",
      gone,
      async (data, _, id) => {
        await theirs(id);
        await data("ticket").delete(id);
      },
    ],
    // These two name no record, as the guide says.
    [
      "only counted",
      gone,
      async (data, _, id) => {
        await data("ticket").count();
        await data("ticket").exists({ title: "a" });
        await theirs(id);
        await data("ticket").delete(id);
      },
    ],
    [
      "changed by the action itself",
      gone,
      async (data, inner, id) => {
        await data("ticket").get(id);
        await data("ticket").update(id, { title: "b" }, { version: 1 });
        await inner("ticket").update(id, { title: "c" }, { version: 2 });
        await data("ticket").delete(id);
      },
    ],
  ];
  for (const [what, expected, work] of parts) {
    assert.deepEqual(await ticketFor(work), expected, what);
  }
});

test(`${engine}: S-049.3: a loop deletes each record that it gets, and stops at one that somebody else changed`, async (t) => {
  const { act, add, theirs, rows } = await actingFor(t, world);
  // One more than a page has.
  const ids = Array.from({ length: 201 }, (_, index) => idOf(1000 + index));
  await add(
    acme,
    ids.map((id, index) => ({ collection: "ticket", id, values: { title: String(1000 + index) } })),
  );
  const before = await rows(acme);
  const changed = ids[150] ?? assert.fail();
  const sweeping = (data: DataAccess) =>
    everyOne(data, async (id) => {
      if (id === ids[20]) {
        await theirs(changed);
      }
      await data("ticket").delete(id);
    });
  await assert.rejects(act(all, sweep, sweeping), conflict);
  const after = await rows(acme);
  assert.deepEqual([after["ticket"]?.length, after["sys_trash"]], [before["ticket"]?.length, undefined]);
  await act(all, sweep, (data) => everyOne(data, (id) => data("ticket").delete(id)));
  const last = await rows(acme);
  assert.deepEqual([last["ticket"], last["sys_trash"]?.length], [undefined, 201]);
});
