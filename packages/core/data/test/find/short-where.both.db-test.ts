// A condition in the short form, `{ status: "opened" }`: every method of the code takes it, and finds the same records.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { both, type Comparison, gt, gte, lt, Money, now, oneOf, startOf, today } from "@unpublished/contracts";
import { stored } from "@unpublished/database";
// From the source: the mark of a page is made with a key of the module.
import { makeRecordStore } from "../../src/run/run.ts";
import { engine } from "../support/database.ts";
import {
  accessFor,
  acme,
  ana,
  app,
  collection,
  desk,
  free,
  member,
  model,
  numbersOf,
  readsOf,
} from "./support/desk.ts";

const kim = { kind: "member", member: ana } as const;

async function collectionsFor(t: TestContext, own = model) {
  const roles = {
    all: own.collections.map(({ name, fields }) =>
      readsOf(
        name,
        fields.map((one) => one.name),
      ),
    ),
  };
  const { database, tables, saveIn } = await desk(t, roles, { foreignKeys: false, model: own });
  const options = { model: own, tables, access: accessFor(roles, own), catalog: [] };
  /** What code reads on this day. */
  const on = (day: string) =>
    makeRecordStore(database, { ...options, now: () => new Date(`${day}T10:00:00Z`) }).read(acme, [member("all")], kim);
  return { saveIn, on };
}

test(`${engine}: (S) the mark of a page is good for its own condition alone, also if two look the same as JSON`, async (t) => {
  const visit = collection("visit", [
    { ...app("fld_title"), name: "title", type: "string", max: 20, ...free },
    { ...app("fld_day"), name: "day", type: "date", ...free },
    { ...app("fld_fee"), name: "fee", type: "money", required: false },
  ]);
  const { saveIn, on } = await collectionsFor(t, { ...model, collections: [visit] });
  await saveIn(
    acme,
    ["a", "b", "c"].map((title, index) => [
      index + 1,
      {
        title,
        day: "2026-11-05",
        fee_amount: "5",
        fee_currency: "EUR",
        created_at: stored("datetime", "2026-11-05T10:00:00Z"),
      },
    ]),
    "visit",
  );
  const { page } = on("2026-12-23")("visit");
  const refused = { code: "data.page_mark_invalid" };
  const euros = (amount: string) => Money.from({ amount, currency: "EUR" });
  const pairs: readonly [field: string, one: Comparison<string | Money>, other: Comparison<string | Money>][] = [
    ["title", lt("m"), lt("n")],
    ["title", both(gte("a"), lt("m")), both(gte("a"), lt("n"))],
    ["title", oneOf(["a", "b", "c"]), oneOf(["a", "b", "c", "d"])],
    ["day", lt(today()), lt(today("-7 days"))],
    ["createdAt", gt(now("-90 days")), gt(now("-91 days"))],
    ["createdAt", lt(now()), lt(startOf("day"))],
    ["fee", lt(euros("6")), lt(euros("7"))],
  ];
  for (const [index, [field, one, other]] of pairs.entries()) {
    const question = { sort: ["title"], limit: 1 };
    assert.equal(JSON.stringify(one), JSON.stringify(other));
    const { next: after = "" } = await page({ ...question, where: { [field]: one } });
    assert.deepEqual(numbersOf((await page({ ...question, where: { [field]: one }, after })).records), [2], `${index}`);
    await assert.rejects(page({ ...question, where: { [field]: other }, after }), refused, `${index}`);
  }

  // The long form, written as the short one is translated, is the same question. So is the short one a day later.
  const question = { sort: ["title"], limit: 1, where: { day: lt(today()) } };
  const { next: after = "" } = await page(question);
  const long = { and: [{ field: "day", op: "lt", value: { today: 0 } }] };
  assert.deepEqual(numbersOf((await page({ ...question, where: long, after })).records), [2]);
  assert.deepEqual(numbersOf((await on("2026-12-24")("visit").page({ ...question, after })).records), [2]);
});
