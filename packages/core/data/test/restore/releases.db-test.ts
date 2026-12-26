// A record that one release deleted and another one brings back, on the tables that both have.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import type { Field, HiddenField } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import type { StoredPast } from "../../src/save/save.ts";
import { actingFor, releaseOn } from "../delete/support/acting.ts";
import { modelOf, text } from "../delete/support/models.ts";
import { acme, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const code = { ...text("code"), unique: true } as Field;
const price = { ...text("price"), type: "money" } as Field;
const [model, newer] = [modelOf({ ticket: [text("title")] }), modelOf({ ticket: [text("title"), code, price] })];
const rights = ["ticket.read", "ticket.delete", "ticket.restore"].map((right) => allow(right));
const own = { all: defineRole("all", { grants: rights }) };
const all = [member("all")];
const [first, second, third] = [1, 2, 3].map(idOf) as [string, string, string];
const ticket = (id: string, value: string) => ({
  ...{ collection: "ticket", id },
  values: { title: "a", code: value, price: { amount: "5.00", currency: "EUR" } },
});

test(`${engine}: (S) S-049.3: what an older server deleted comes back whole, but only on a server that knows all of it`, async (t) => {
  const { add, act, restore, rows, others, allTables } = await actingFor(t, { model, newer, own });
  await add(acme, [ticket(first, "Tür")]);
  const before = await rows(acme);
  await act(all, "ticket.delete", (data) => data("ticket").delete(first));
  const deleted = await rows(acme);
  await assert.rejects(
    restore(all, "ticket", first),
    (error) => error instanceof DataError && error.code === "migration.release_too_old",
  );
  assert.deepEqual(await rows(acme), deleted);

  const now = releaseOn({ model: newer, own, database: others, tables: allTables, from: 800_000 });
  assert.equal(await now.restore(all, "ticket", first), 3);
  const after = await rows(acme);
  const [row] = after["ticket"] ?? [];
  assert.deepEqual(row, { ...before["ticket"]?.[0], version: row?.["version"], edit_version: row?.["edit_version"] });
  const folds = Object.keys(before).filter((name) => name.startsWith("sys_fold"));
  assert.ok(folds.length > 0);
  assert.deepEqual(
    folds.map((name) => after[name]),
    folds.map((name) => before[name]),
  );
});

test(`${engine}: (S) S-049.3: a value of a disabled plugin goes back into its column, but not if it is taken by now`, async (t) => {
  const { add, act, rows, others, tables, allTables } = await actingFor(t, { model, newer, own });
  const hiddenFields = [code, price].map(
    (field): HiddenField => ({ collection: { owner: "app", id: "col_ticket" }, field }),
  );
  const past: StoredPast = {
    finished: [
      { migration: { model: newer, hidden: [], changes: [] } },
      { migration: { model, hidden: [], hiddenFields, changes: [] } },
    ],
    tables: allTables,
  };
  const now = releaseOn({ model, own, database: others, tables, past, from: 800_000 });
  await add(acme, [ticket(first, "T1"), ticket(second, "T2")]);
  for (const id of [first, second]) {
    await act(all, "ticket.delete", (data) => data("ticket").delete(id));
  }
  await add(acme, [ticket(third, "T2")]);
  for (const id of [first, second]) {
    assert.equal(await now.restore(all, "ticket", id), 3);
  }
  const found = (await rows(acme))["ticket"] ?? [];
  assert.deepEqual(
    found.map((row) => [row["id"], row["code"], Number(row["price_amount"])]),
    [
      [first, "T1", 5],
      [second, null, 5],
      [third, "T2", 5],
    ],
  );
  // Nobody hears of these fields, also not in the history.
  const entries = ((await rows(acme))["sys_change"] ?? []).filter(({ kind }) => kind === "restore");
  assert.deepEqual(
    entries.map(({ fields }) => Object.keys(Object(fields))),
    [[], []],
  );
});
