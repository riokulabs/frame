// What comes back with a record: what the same deletion took along, and the links that are still free.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import { actingFor } from "../delete/support/acting.ts";
import { graph, recordsFrom } from "../delete/support/graph.ts";
import { link, modelOf, state, text } from "../delete/support/models.ts";
import { acme, birch, idOf, member } from "../save/support/desk.ts";
import { engine, onceOf } from "../support/database.ts";

const once = onceOf(test);

const all = [member("all")];
/** Somebody who may do everything. Nobody can delete or restore a message by itself. */
const worldOf = (model: Model) => ({
  model,
  own: {
    all: defineRole("all", {
      grants: model.collections.flatMap(({ name, mode }) =>
        ["read", ...(mode === "normal" ? ["update", "delete", "restore"] : [])].map((verb) => allow(`${name}.${verb}`)),
      ),
    }),
  },
});
const helpdesk = modelOf(
  {
    team: [text("name")],
    ticket: [text("title"), link("team", "team", "unlink"), state("status")],
    message: [link("ticket", "ticket", "cascade", true)],
    task: [link("ticket", "ticket", "cascade", true), state("status")],
  },
  ["message"],
);
const open = { status: "st_open" };

once(
  `${engine}: (S) S-049.3: a ticket comes back without its team, and the team brings back only the links that it lost`,
  async (t) => {
    const { add, act, restore, rows } = await actingFor(t, worldOf(helpdesk));
    const [blue, ticket, second, third] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
    const [hello, answer, week, call, visit] = [5, 6, 7, 8, 9].map(idOf) as [string, string, string, string, string];
    const records = [
      { collection: "team", id: blue, values: { name: "Blue" } },
      { collection: "ticket", id: ticket, values: { title: "Tür", team: blue, ...open } },
      { collection: "ticket", id: second, values: { title: "1042", team: blue, ...open } },
      { collection: "ticket", id: third, values: { title: "1043", team: blue, status: "st_shut" } },
      ...[hello, answer].map((id) => ({ collection: "message", id, values: { ticket } })),
      ...[week, call, visit].map((id) => ({ collection: "task", id, values: { ticket, ...open } })),
    ];
    await add(acme, records);
    await add(birch, records);
    const [before, theirs] = [await rows(acme), await rows(birch)];
    const remove = (collection: string, id: string) =>
      act(all, `${collection}.delete`, (data) => data(collection).delete(id));
    await remove("task", week);
    await remove("ticket", ticket);
    await remove("team", blue);

    assert.equal(await restore(all, "ticket", ticket), 3);
    const found = async (name: string) =>
      ((await rows(acme))[name] ?? []).map((row) => [
        row["id"],
        row["team_id"] ?? row["ticket_id"] ?? null,
        row["version"],
      ]);
    assert.deepEqual(await found("ticket"), [
      [ticket, null, 3],
      [second, null, 2],
      [third, null, 2],
    ]);
    assert.deepEqual(
      await found("message"),
      [hello, answer].map((id) => [id, ticket, 3]),
    );
    assert.deepEqual(
      await found("task"),
      [call, visit].map((id) => [id, ticket, 3]),
    );
    const changes = ((await rows(acme))["sys_change"] ?? []).filter(({ kind }) => kind === "restore");
    assert.deepEqual(
      changes.map(({ record, version, fields }) => [record, version, Object.keys(Object(fields))]),
      [[ticket, 3, ["app.fld_team"]], ...[hello, answer, call, visit].map((id) => [id, 3, []])],
    );
    // A copy from before the deletion fits no more.
    const old = act(all, "ticket.update", (data) => data("ticket").update(ticket, { title: "b" }, { version: 1 }));
    await assert.rejects(old, (error) => error instanceof DataError && error.code === "data.version_conflict");

    assert.equal(await restore(all, "team", blue), 3);
    assert.deepEqual(await found("ticket"), [
      [ticket, null, 3],
      [second, blue, 3],
      [third, blue, 3],
    ]);
    const after = await rows(acme);
    assert.deepEqual(
      after["sys_trash"]?.map(({ record }) => record),
      [week],
    );
    assert.equal(after["sys_trash_link"], undefined);
    // A search finds it as before, also without the accent.
    const folds = Object.keys(before).filter((name) => name.startsWith("sys_fold"));
    assert.ok(folds.length > 0);
    assert.deepEqual(
      folds.map((name) => after[name]),
      folds.map((name) => before[name]),
    );
    assert.deepEqual(await rows(birch), theirs);
  },
);

test(`${engine}: S-049.3: 14 generated trees are deleted and restored, also in circles, and all is as before`, async (t) => {
  const { add, set, act, restore, rows } = await actingFor(t, worldOf(graph));
  let restored = 0;
  /** The records by their IDs, without what has to be another number. */
  const standing = async () => {
    const all_ = await rows(acme);
    return ["box", "item", "log"].flatMap((name) =>
      (all_[name] ?? []).map(({ version, edit_version, updated_at, updated_by, ...row }) => {
        assert.equal(version, edit_version);
        return row;
      }),
    );
  };
  for (let seed = 0; seed < 14; seed += 1) {
    // Each case has IDs of its own, and all stand in one workspace.
    const move = (id: string | null) => (id === null ? null : id.replace(/0{4}(?=\d{4}$)/, String(seed + 1000)));
    const records = recordsFrom(seed).map(({ collection, id, values }) => ({
      ...{ collection, id: String(move(id)) },
      values: Object.fromEntries(Object.entries(values).map(([name, to]) => [name, move(to)])),
    }));
    const needed = (one: (typeof records)[number], isNeeded: boolean) => ({
      ...one,
      values: Object.fromEntries(
        Object.entries(one.values).filter(([name]) => ["box", "item"].includes(name) === isNeeded),
      ),
    });
    await add(
      acme,
      records.map((one) => needed(one, true)),
    );
    for (const one of records.filter(({ collection }) => collection !== "log")) {
      await set(acme, needed(one, false));
    }
    const before = await standing();
    const { collection, id } = records[seed % 2 === 0 ? 0 : 4] ?? assert.fail();
    const isGone = await act(all, `${collection}.delete`, (data) => data(collection).delete(id)).then(
      () => true,
      (error: unknown) =>
        error instanceof DataError && error.code === "data.in_use" ? false : assert.fail(String(error)),
    );
    if (isGone) {
      restored += 1;
      assert.notDeepEqual(await standing(), before, `seed ${seed}`);
      await restore(all, collection, id);
      assert.deepEqual(await standing(), before, `seed ${seed}`);
      const { sys_trash: trash, sys_trash_link: links, sys_record: entries = [] } = await rows(acme);
      assert.deepEqual(
        [trash, links, entries.filter((one) => one["state"] !== "live" || one["ended_at"] !== null)],
        [undefined, undefined, []],
      );
    }
  }
  assert.ok(restored > 5, String(restored));
});
