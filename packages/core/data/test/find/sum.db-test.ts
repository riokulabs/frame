// What code adds up: exact to the last digit, and only over what whoever asks may see.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import { all, allow, Decimal, empty, lt, type RuleFunction, related } from "@unpublished/contracts";
import { makeRecordStore } from "@unpublished/data";
import { stored } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { remove } from "../../src/delete/delete.ts";
import { giveOut } from "../../src/give-out/give-out.ts";
import { restore } from "../../src/restore/restore.ts";
import { historyOf } from "../../src/run/history-of.ts";
import { savesOf } from "../../src/save/save.ts";
import { engine, onceOf } from "../support/database.ts";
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

const once = onceOf(test);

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
const lines = collection("line", [
  { ...field("text"), type: "string", max: 20, ...free },
  { ...field("currency"), type: "string", max: 20, ...free },
  { ...field("hours"), type: "integer", ...free },
  { ...field("day"), type: "date", ...free },
  { ...field("kind"), type: "enum", options: ["work", "part"], ...free },
  {
    ...{ ...field("sale"), type: "relation", ...free, target: app("col_sale") },
    ...{ global: false, onDelete: "restrict" },
  },
]);
const linesOfSale = [{ collection: app("col_line"), field: app("fld_sale") }];
const own: Model = { ...model, collections: [{ ...sales, pointedAtBy: linesOfSale }, lines] };
const ofLine = ["text", "currency", "hours", "day", "kind", "sale"];
const withLines: RuleFunction = ({ record }) => related(record, "line.sale").some((one) => one.text.isSet());
const names = ["team", "pieces", "large", "price", "exact", "weight", "fee"];
const isRed: Parameters<typeof readsOf>[2] = (record) => record["team"]?.eq("red");
const roles = {
  everything: [readsOf("sale", names), readsOf("line", ofLine)],
  "with-lines": [allow("sale.read", { fields: names, where: withLines }), readsOf("line", ofLine)],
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

/** The digits after the point that each field has. */
const digitsOf = { pieces: 0, large: 0, price: 2, exact: 4, fee: 4 } as const;
/** Added up in code. `Decimal` leaves out zeros at the end, and a field keeps them. */
function inCode(name: keyof typeof digitsOf, values: readonly (string | null)[]): string {
  const [whole = "", part = ""] = String(Decimal.sum(values.filter((one) => one !== null))).split(".");
  const digits = digitsOf[name];
  return digits === 0 ? whole : `${whole}.${part.padEnd(digits, "0")}`;
}

async function shop(t: TestContext) {
  const { database, tables, save, saveIn } = await desk(t, roles, { foreignKeys: false, model: own });
  const options = { model: own, tables, access: accessFor(roles, own), catalog: [] };
  await saveIn(acme, rowsOf(saved), "sale");
  const { read } = makeRecordStore(database, options);
  const as = (role: string, company = acme) => read(company, [member(...role.split(" "))], undefined)("sale");
  return { database, options, save, saveIn, read, as };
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
    assert.equal(inCode(name, values), total, `${name} in code`);
  }
  assert.deepEqual([await sum("price", { team: "red" }), await sum("price", { price: lt("1") })], ["0.30", "0.30"]);
  // Only an empty value fits, and then nothing at all does.
  for (const which of [{ team: "none" }, { team: "nobody" }]) {
    const sums = await Promise.all(["pieces", "large", "price", "exact"].map((name) => sum(name, which)));
    assert.deepEqual(sums, ["0", "0", "0.00", "0.0000"], which.team);
  }
  for (const name of ["weight", "team", "version", "fee.currency", "nothing", "__proto__"]) {
    await assert.rejects(sum(name), { code: "input.invalid", fields: [name] }, name);
  }
});

test(`${engine}: 500 values by chance, and 1,000 times the largest and the smallest, give what Decimal gives`, async (t) => {
  const { database, as } = await shop(t);
  let seed = 1393;
  const next = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const digits = (count: number) => Array.from({ length: count }, () => next(10)).join("");
  /** With so many digits before and after the point. Some are 0, and some are missing. */
  const chance = (before: number, after: number) => {
    const whole = next(9) === 0 ? "0" : String(BigInt(digits(before)));
    const part = after === 0 ? "" : `.${whole === "0" ? "0".repeat(after) : digits(after)}`;
    return next(7) === 0 ? null : `${next(2) === 0 || whole === "0" ? "" : "-"}${whole}${part}`;
  };
  const rows = Array.from({ length: 500 }, () => ({
    ...{ pieces: chance(6, 0), large: chance(18, 0), price: chance(8, 2), exact: chance(34, 4) },
    ...{ fee: chance(15, 4), currency: ["USD", "CHF", "EUR"][next(3)] ?? "" },
  }));
  const extremes = Array.from({ length: 2000 }, (_, index) =>
    index < 1000
      ? { team: "top", large: most, exact: nearly }
      : { team: "bottom", large: "-9223372036854775808", exact: `-${nearly}` },
  );
  const odd = [
    { team: "top", large: "1", exact: "0.0001" },
    { team: "bottom", large: "-3", exact: "-0.0003" },
    { team: "even", price: "1.00" },
    { team: "even", price: "-1.00" },
  ];
  await database.transaction(birch, async (session) => {
    const at = stored("datetime", "2026-12-23T10:00:00Z");
    const exactly = (form: "bigint" | "decimal", value: string | null | undefined) =>
      typeof value === "string" ? stored(form, value) : null;
    const all: readonly Partial<
      Record<"team" | "pieces" | "large" | "price" | "exact" | "fee" | "currency", string | null>
    >[] = [...rows.map((one) => ({ ...one, team: "chance" })), ...extremes, ...odd];
    const written = all.map(({ team, pieces, large, price, exact, fee, currency }, index) => ({
      ...{ workspace_id: birch, id: idOf(index + 1), version: 1, edit_version: 1, created_at: at, updated_at: at },
      ...{ team, pieces: typeof pieces === "string" ? Number(pieces) : null, large: exactly("bigint", large) },
      ...{ price: exactly("decimal", price), exact: exactly("decimal", exact), fee_amount: exactly("decimal", fee) },
      fee_currency: typeof fee === "string" ? currency : null,
    }));
    for (let from = 0; from < written.length; from += 500) {
      await session.run(session.build.insertInto("sale").values(written.slice(from, from + 500)));
    }
  });
  const { sum } = as("everything", birch);
  for (const name of ["pieces", "large", "price", "exact"] as const) {
    assert.equal(
      await sum(name, { team: "chance" }),
      inCode(
        name,
        rows.map((one) => one[name]),
      ),
      name,
    );
  }
  const byCurrency = ["CHF", "EUR", "USD"].map((currency) => ({
    amount: inCode(
      "fee",
      rows.filter((one) => one.currency === currency).map(({ fee }) => fee),
    ),
    currency,
  }));
  assert.deepEqual(await sum("fee", { team: "chance" }), byCurrency);
  const wanted = [
    ["top", "large", "9223372036854775807001"],
    ["top", "exact", "9999999999999999999999999999999999999.9001"],
    ["bottom", "large", "-9223372036854775808003"],
    ["bottom", "exact", "-9999999999999999999999999999999999999.9003"],
    ["even", "price", "0.00"],
  ] as const;
  for (const [team, name, total] of wanted) {
    assert.equal(await sum(name, { team }), total, `${team} ${name}`);
  }
});

once(`${engine}: (S) a record counts once, however many ways lead to it`, async (t) => {
  const { saveIn, read, as } = await shop(t);
  // Two lines of the first sale, one of the second, and none of the others.
  const line = (sale: number, hours: number) => ({ text: "a", sale_id: idOf(sale), hours, currency: "EUR" });
  await saveIn(
    acme,
    [
      [11, line(1, 2)],
      [12, line(1, 3)],
      [13, line(2, 4)],
    ],
    "line",
  );
  const both = { amount: "15.0000", currency: "EUR" };
  for (const [role, count, pieces, fees] of [
    ["with-lines", 2, "2", [both]],
    ["with-lines red", 2, "2", [both]],
    ["everything with-lines red", 4, "7", [both, { amount: "7.0000", currency: "USD" }]],
  ] as const) {
    const sale = as(role);
    assert.deepEqual(
      [await sale.count(), await sale.sum("pieces"), await sale.sum("fee")],
      [count, pieces, fees],
      role,
    );
  }
  const { sum } = read(acme, [member("everything")], undefined)("line");
  // Here `currency` is a field, so this is a filter.
  assert.deepEqual([await sum("hours", { currency: "EUR" }), await sum("hours", { currency: "USD" })], ["9", "0"]);
  for (const name of ["day", "kind", "sale"]) {
    await assert.rejects(sum(name), { code: "input.invalid", fields: [name] }, name);
  }
});

once(`${engine}: money gives one amount for each currency, or the one that was named`, async (t) => {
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

once(`${engine}: (S) what is hidden is in no sum, and nobody gets one that would tell of it`, async (t) => {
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
  const words = (question: Promise<unknown>) =>
    question.then(
      () => assert.fail("It was answered."),
      (error: Error) => error.message,
    );
  for (const team of ["red", "nobody"]) {
    await assert.rejects(some.sum("price", { team }), refused(notReadable, "price"), team);
    assert.equal(await words(some.sum("price", { team })), await words(some.sum("price")));
  }
  await assert.rejects(some.sum("pieces", { price: lt("1") }), refused(notReadable, "price"));
  await assert.rejects(some.sum("price", all(), { certain: true }), refused("access.denied"));
  await assert.rejects(red.sum("pieces", all(), { certain: true }), refused("access.denied"));
  assert.doesNotMatch(await words(red.sum("pieces", all(), { certain: true })), /\d/u);
  await assert.rejects(as("nothing").sum("pieces"), refused("access.denied"));
});

once(`${engine}: (S) each company gets its own sum, and an action also what it has just saved`, async (t) => {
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
    const saving = savesOf(options, { remove, restore, giveOut, historyOf })(session, {
      ...head,
      cause: "request",
      caller: "member:1",
    });
    const dataFor = (...bearers: Principal[]) => saving.part({ name: "sale.look", by }, bearers).data("sale");
    assert.equal(await dataFor(member("everything")).sum("pieces"), "37");
    // In the code of a plugin, both have to be allowed: the person, and the role of the plugin.
    assert.equal(await dataFor(member("everything"), { kind: "system", roles: ["red"] }).sum("pieces"), "2");
  });
});
