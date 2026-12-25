// What code adds up: exact to the last digit, and only over what whoever asks may see.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { all, Decimal, empty, lt } from "@unpublished/contracts";
import { makeRecordStore } from "@unpublished/data";
import { stored } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { savesOf } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import {
  accessFor,
  acme,
  ana,
  app,
  birch,
  collection,
  desk,
  free,
  idOf,
  member,
  model,
  readsOf,
} from "./support/desk.ts";

const field = (name: string) => ({ ...app(`fld_${name}`), name });
const sales = collection("sale", [
  { ...field("team"), type: "string", max: 20, ...free },
  { ...field("pieces"), type: "integer", ...free },
  { ...field("large"), type: "bigint", ...free },
  { ...field("price"), type: "decimal", precision: 10, scale: 2, ...free },
  { ...field("exact"), type: "decimal", precision: 38, scale: 4, ...free },
  { ...field("weight"), type: "float", required: false },
  { ...field("fee"), type: "money", required: false },
]);
const own: Model = { ...model, collections: [sales] };
const names = ["team", "pieces", "large", "price", "exact", "weight", "fee"];
const isRed: Parameters<typeof readsOf>[2] = (record) => record["team"]?.eq("red");
const roles = {
  everything: [readsOf("sale", names)],
  red: [readsOf("sale", names, isRed)],
  "pieces-and-red": [readsOf("sale", ["team", "pieces"]), readsOf("sale", names, isRed)],
  nothing: [],
};

const [most, nearly] = ["9223372036854775807", "9999999999999999999999999999999999.9999"];
const saved = [
  { team: "red", pieces: 3, large: most, price: "0.10", exact: nearly, fee: ["5.5", "EUR"] },
  { team: "red", pieces: -1, large: most, price: "0.20", exact: nearly, fee: ["9.5", "EUR"] },
  { team: "none" },
  { team: "blue", pieces: 5, large: "1", price: "1249.70", exact: "0.0001", fee: ["7", "USD"] },
] as const;
type Sale = Partial<Record<"team" | "large" | "price" | "exact", string>> & {
  pieces?: number;
  fee?: readonly string[];
};

const rowsOf = (all: readonly Sale[], first = 1) =>
  all.map(({ team, pieces, large, price, exact, fee }, index) => {
    const amounts = {
      ...(large !== undefined && { large: stored("bigint", large) }),
      ...(price !== undefined && { price: stored("decimal", price) }),
      ...(exact !== undefined && { exact: stored("decimal", exact) }),
      ...(fee !== undefined && { fee_amount: stored("decimal", fee[0] ?? ""), fee_currency: fee[1] }),
    };
    return [
      first + index,
      { ...(team !== undefined && { team }), ...(pieces !== undefined && { pieces }), ...amounts },
    ] as const;
  });

async function shop(t: TestContext) {
  const { database, tables, save, saveIn } = await desk(t, roles, { foreignKeys: false, model: own });
  const options = { model: own, tables, access: accessFor(roles, own), catalog: [] };
  await saveIn(acme, rowsOf(saved), "sale");
  const { read } = makeRecordStore(database, options);
  const as = (role: string, company = acme) => read(company, [member(role)])("sale");
  return { database, options, save, saveIn, as };
}

test(`${engine}: a sum is that of Decimal in code, also beyond what a number of JavaScript can hold`, async (t) => {
  const { sum } = (await shop(t)).as("everything");
  const wanted = {
    pieces: "7",
    large: "18446744073709551615",
    price: "1250.00",
    exact: "19999999999999999999999999999999999.9999",
  } as const;
  for (const [name, total] of Object.entries(wanted) as [keyof typeof wanted, string][]) {
    assert.equal(await sum(name), total, name);
    const values = (saved as readonly Sale[]).flatMap((one) => (one[name] === undefined ? [] : [String(one[name])]));
    assert.equal(String(Decimal.sum(values)), total, `${name} in code`);
  }
  assert.deepEqual([await sum("price", { team: "red" }), await sum("price", { price: lt("1") })], ["0.30", "0.30"]);
  // Only an empty value fits, and then nothing at all does.
  for (const which of [{ team: "none" }, { team: "nobody" }]) {
    const sums = await Promise.all(["pieces", "large", "price", "exact"].map((name) => sum(name, which)));
    assert.deepEqual(sums, ["0", "0", "0.00", "0.0000"], which.team);
  }
  for (const name of ["weight", "team", "version", "fee.currency", "nothing"]) {
    await assert.rejects(sum(name), { code: "input.invalid", fields: [name] }, name);
  }
});

test(`${engine}: money gives one amount for each currency, or the one that was named`, async (t) => {
  const { sum } = (await shop(t)).as("everything");
  const [euros, dollars] = [
    { amount: "15.0000", currency: "EUR" },
    { amount: "7.0000", currency: "USD" },
  ];
  assert.deepEqual(await sum("fee"), [euros, dollars]);
  assert.deepEqual(await sum("fee", { team: "blue" }), [dollars]);
  assert.deepEqual(await sum("fee", { fee: empty() }), []);
  assert.deepEqual(await sum("fee", all(), { currency: "EUR" }), euros);
  assert.deepEqual(await sum("fee", { team: "blue" }, { currency: "EUR" }), { amount: "0.0000", currency: "EUR" });
  await assert.rejects(sum("fee", all(), { currency: "eur" }), { code: "input.invalid" });
});

test(`${engine}: (S) what is hidden is in no sum, and nobody gets one that would tell of it`, async (t) => {
  const { as } = await shop(t);
  const red = as("red");
  assert.deepEqual([await red.sum("pieces"), await red.sum("price")], ["2", "0.30"]);
  // Dollars are only on a hidden one.
  assert.deepEqual(await red.sum("fee"), [{ amount: "15.0000", currency: "EUR" }]);
  assert.deepEqual(await red.sum("fee", all(), { currency: "USD" }), { amount: "0.0000", currency: "USD" });
  const some = as("pieces-and-red");
  assert.equal(await some.sum("pieces", all(), { certain: true }), "7");
  const refused = (code: string, ...fields: string[]) => (fields.length === 0 ? { code } : { code, fields });
  const notReadable = "access.field_not_readable";
  await assert.rejects(some.sum("price"), refused(notReadable, "price"));
  // Also if only records fit that would show it.
  await assert.rejects(some.sum("price", { team: "red" }), refused(notReadable, "price"));
  await assert.rejects(some.sum("pieces", { price: lt("1") }), refused(notReadable, "price"));
  await assert.rejects(some.sum("price", all(), { certain: true }), refused("access.denied"));
  await assert.rejects(red.sum("pieces", all(), { certain: true }), refused("access.denied"));
  await assert.rejects(as("nothing").sum("pieces"), refused("access.denied"));
});

test(`${engine}: (S) each company gets its own sum, and an action also what it has just saved`, async (t) => {
  const { database, options, save, saveIn, as } = await shop(t);
  await saveIn(birch, rowsOf([...saved, { pieces: 100, fee: ["1", "CHF"] }]), "sale");
  assert.deepEqual([await as("everything").sum("pieces"), await as("everything", birch).sum("pieces")], ["7", "107"]);
  assert.deepEqual(
    [await as("everything").sum("fee", all(), { currency: "CHF" }), await as("everything", birch).count()],
    [{ amount: "0.0000", currency: "CHF" }, 5],
  );
  await database.transaction(acme, async (session) => {
    await save(session, rowsOf([{ pieces: 30 }], 50), "sale");
    const head = { id: idOf(900), now: "2026-12-23T10:00:00.000Z", newId: () => idOf(901), action: "sale.look" };
    const by = { kind: "member", member: ana } as const;
    const saving = savesOf(options)(session, { ...head, cause: "request", caller: "member:1" });
    const { data } = saving.part({ name: "sale.look", by }, [member("everything")]);
    assert.equal(await data("sale").sum("pieces"), "37");
  });
});
