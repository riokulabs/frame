// RFC 24 rules 33 to 38 and 40 on a server: who changed which field, and that the entries prove it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { collect, type RecordChange, writeHistory } from "../../src/history/history.ts";
import type { ChangePart, CommitHead } from "../../src/save/save.ts";
import { acme, anaId, commitId, idOf, model, now } from "../save/support/desk.ts";
import { everythingIn } from "../save/support/everything.ts";
import { provenChanges } from "../save/support/proven.ts";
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
