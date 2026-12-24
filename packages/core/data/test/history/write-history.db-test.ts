// RFC 24 rules 33 to 38 and 40 on a server: who changed which field, and that the entries prove it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { collect, type RecordChange, writeHistory } from "../../src/history/history.ts";
import type { ChangePart, CommitHead } from "../../src/save/save.ts";
import { acme, ana, anaId, begun, commitId, idOf, model, now } from "../save/support/desk.ts";
import { everythingIn } from "../save/support/everything.ts";
import { provenChanges, provenIn } from "../save/support/proven.ts";
import { databaseFor, engine } from "../support/database.ts";

async function historyOf(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const head: CommitHead = {
    ...{ id: commitId, now, newId: () => assert.fail("No ID is needed."), action: "ticket.raise", cause: "request" },
    ...{ caller: "token:1", member: anaId },
  };
  /** What no code can do yet: `update` comes later. */
  const write = (parts: readonly ChangePart[], changes: readonly RecordChange[]) =>
    database.transaction(acme, async (session) => {
      const history = collect();
      changes.forEach(history.add);
      await writeHistory(session, head, parts, history.runs());
    });
  return { database, tables, write, everything: () => everythingIn(database, tables) };
}

const change = (part: number, version: number, values: Record<string, readonly [Json, Json]>): RecordChange => ({
  ...{ collection: { owner: "app", id: "col_ticket", mode: "normal" }, id: idOf(1), kind: "update", version, part },
  fields: Object.entries(values).map(([id, [old, value]]) => ({ field: { owner: "app", id }, old, now: value })),
});

const byToken = { kind: "token", token: idOf(7), member: anaId, scope: "everything" } as const;
const parts: ChangePart[] = [
  { name: "ticket.raise", by: byToken },
  { name: "ticket.assign", by: byToken, causedBy: 0 },
  { name: "sla.watch", by: { kind: "system", role: "sla" }, causedBy: 1 },
];
const three = [
  change(0, 2, { fld_priority: ["low", "high"], fld_team: [null, "a"] }),
  change(1, 3, { fld_team: ["a", "b"] }),
  change(2, 4, { fld_team: ["b", null], fld_priority: ["high", "urgent"] }),
];

test(`${engine}: RFC 24 rules 34, 35 and 37: an action, one that it calls and a hook give three entries`, async (t) => {
  const { write, everything } = await historyOf(t);
  await write(parts, three);
  const row = { workspace_id: acme, record: idOf(1), commit: commitId, collection: "app.col_ticket", kind: "update" };
  const [team, priority] = ["app.fld_team", "app.fld_priority"];
  assert.deepEqual(provenIn(await everything()), {
    sys_commit: [
      {
        ...{ workspace_id: acme, id: commitId, at: now, action: "ticket.raise", cause: "request", member: anaId },
        ...{ parts, form: 1 },
      },
    ],
    sys_outbox: [{ workspace_id: acme, commit: commitId, at: now, events: [], form: 1 }],
    changes: [
      { ...row, at: now, version: 2, part: 0, values: { [priority]: ["low", "high"], [team]: [null, "a"] } },
      { ...row, at: now, version: 3, part: 1, values: { [team]: ["a", "b"] } },
      { ...row, at: now, version: 4, part: 2, values: { [team]: ["b", null], [priority]: ["high", "urgent"] } },
    ],
  });
});

test(`${engine}: (S) RFC 24 rule 38: after the values of a field are removed, the others are still proven`, async (t) => {
  const { database, write, everything } = await historyOf(t);
  await write(parts, three);
  const before = await everything();
  const salts = (before.sys_change_values ?? []).flatMap((row) =>
    Object.values((row as { values: Record<string, Json[]> }).values).map((saved) => saved[2]),
  );
  assert.equal(new Set(salts).size, 5, "each value has a salt of its own");
  for (const row of before.sys_change_values as { version: number; values: Record<string, Json> }[]) {
    const { "app.fld_team": _, ...values } = row.values;
    await database.transaction(acme, ({ build, run }) =>
      run(
        build
          .updateTable("sys_change_values")
          .set({ values: JSON.stringify(values) })
          .where("workspace_id", "=", acme)
          .where("record", "=", idOf(1))
          .where("version", "=", row.version),
      ),
    );
  }
  const after = await everything();
  assert.deepEqual(after.sys_change, before.sys_change);
  assert.deepEqual(
    provenChanges(after).map(({ values }) => values),
    [{ "app.fld_priority": ["low", "high"] }, {}, { "app.fld_priority": ["high", "urgent"] }],
  );
});

test(`${engine}: RFC 24 rules 33 and 36: changed and changed back leaves the action, and no entry of the record`, async (t) => {
  const { write, everything } = await historyOf(t);
  await write(parts.slice(0, 1), [
    change(0, 2, { fld_priority: ["low", "high"] }),
    change(0, 2, { fld_priority: ["high", "low"] }),
  ]);
  assert.deepEqual(Object.keys(await everything()).toSorted(), ["sys_commit", "sys_outbox"]);
});

test(`${engine}: RFC 24 rule 40: a record that can only be added has the names of its fields, and no value`, async (t) => {
  const { database, tables, everything } = await historyOf(t);
  await database.transaction(acme, async (session) => {
    const { save, create } = begun(session, tables, { part: { name: "event.create" } });
    await create({ label: "marked" }, "event");
    await save.end([]);
  });
  const all = await everything();
  assert.deepEqual(
    all.sys_change?.map((row) => (row as { fields: unknown }).fields),
    [{ "app.fld_label": null }],
  );
  assert.equal(all.sys_change_values, undefined);
  // The record has the value, and so has the row that finds it (RFC 28 rule 5). The history has it nowhere.
  const { event, sys_fold1_event_7663618bfd: folds, ...others } = all;
  assert.deepEqual([event?.length, folds?.length], [1, 1]);
  assert.doesNotMatch(JSON.stringify(others), /marked/);
});

test(`${engine}: RFC 24 rule 34: each new record names the part that made it, and a failure leaves nothing`, async (t) => {
  const { database, tables, everything } = await historyOf(t);
  const run = (end: () => void) =>
    database.transaction(acme, async (session) => {
      const { save, create } = begun(session, tables);
      const called = save.part({ name: "customer.create", by: ana, causedBy: 0 }, [
        { kind: "member", member: anaId, roles: ["writer"] },
      ]);
      await called.data("customer").create({ name: "Kim" });
      await create({ title: "Help" });
      await save.end([]);
      end();
    });
  await assert.rejects(
    run(() => {
      throw new Error("The action failed at its end.");
    }),
    /failed at its end/,
  );
  assert.deepEqual(await everything(), {});
  await run(() => {});
  const { changes = [], sys_commit: commits = [] } = provenIn(await everything());
  assert.deepEqual(
    changes.map(({ collection, part, values }) => [collection, part, values]),
    [
      ["app.col_customer", 1, { "app.fld_name": [null, "Kim"] }],
      [
        ...["app.col_ticket", 0],
        { "app.fld_title": [null, "Help"], "app.fld_priority": [null, "normal"], "app.fld_status": [null, "st_new"] },
      ],
    ],
  );
  assert.deepEqual((commits[0] as { parts: unknown }).parts, [
    { name: "ticket.create", by: ana },
    { name: "customer.create", by: ana, causedBy: 0 },
  ]);
});
