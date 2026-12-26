// A record that one release deleted and another one brings back, on the tables that both have.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import type { Field, HiddenField } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import type { StoredPast } from "../../src/save/save.ts";
import { actingFor, releaseOn } from "../delete/support/acting.ts";
import { modelOf, text } from "../delete/support/models.ts";
import { acme, model as desk, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const code = { ...text("code"), unique: true } as Field;
const price = { ...text("price"), type: "money" } as Field;
/** A field of each type. */
const [each = []] = desk.collections.filter(({ name }) => name === "sample").map(({ fields }) => fields);
const later = [code, price, ...each];
const [model, newer] = [modelOf({ ticket: [text("title")] }), modelOf({ ticket: [text("title"), ...later] })];
const moment = "2026-12-24T08:00:00.120Z";
const ofEach = {
  ...{ body: "long", count: 3, large: "9007199254740993", rate: "1.50", share: 0.5, urgent: false, day: "2026-12-24" },
  ...{ clock: "08:00:00", due: moment, fee: { amount: "7.25", currency: "USD" }, shift: { start: moment, end: null } },
  visit: { local: "2026-12-24T08:00:00", zone: "Europe/Berlin" },
};
const rights = ["ticket.read", "ticket.delete", "ticket.restore"].map((right) => allow(right));
const own = { all: defineRole("all", { grants: rights }) };
const all = [member("all")];
const [first, second, third] = [1, 2, 3].map(idOf) as [string, string, string];
const ticket = (id: string, value: string) => ({
  ...{ collection: "ticket", id },
  values: { title: "a", code: value, price: { amount: "5.00", currency: "EUR" }, ...ofEach },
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
  const folds = Object.keys(before).filter((name) => name.startsWith("sys_fold"));
  assert.ok(folds.length > 0);
  // Then the newer one deletes and restores it by itself.
  for (const version of [3, 5]) {
    assert.equal(await now.restore(all, "ticket", first), version);
    const after = await rows(acme);
    const numbers = {
      version: after["ticket"]?.[0]?.["version"],
      edit_version: after["ticket"]?.[0]?.["edit_version"],
    };
    assert.deepEqual(after["ticket"], [{ ...before["ticket"]?.[0], ...numbers }]);
    assert.deepEqual(
      folds.map((name) => after[name]),
      folds.map((name) => before[name]),
    );
    await now.act(all, "ticket.delete", (data) => data("ticket").delete(first));
  }
});

test(`${engine}: (S) S-049.3: a value of a disabled plugin goes back into its column, but not if it is taken by now`, async (t) => {
  const { add, act, rows, others, tables, allTables } = await actingFor(t, { model, newer, own });
  const hiddenFields = later.map((field): HiddenField => ({ collection: { owner: "app", id: "col_ticket" }, field }));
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
