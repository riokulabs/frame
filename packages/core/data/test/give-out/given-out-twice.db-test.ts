// How many records take what somebody else has already, before a new entry begins to count.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Model } from "@unpublished/schema";
import { givenOutTwice } from "../../src/give-out/give-out.ts";
import { acme, birch, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { bookings, hours, lastSummer, model } from "./support/bookings.ts";

const app = (id: string) => ({ owner: "app", id });
const entryOf = ({ owner, id }: Collection, entry: string) => ({ collection: { owner, id }, entry });
const everyEntry = model.collections.flatMap((one) => (one.takes ?? []).map(({ id }) => entryOf(one, id)));
const ofRepair = everyEntry.filter(({ collection }) => collection.id === "col_repair");

test(`${engine}: (S) what is given out twice is counted by records, and only where a new entry has a part in it`, async (t) => {
  const { add, others: database, tables } = await bookings(t);
  const count = (entries: typeof everyEntry, workspaceId = acme) =>
    givenOutTwice({ database, model, tables }, { workspaceId, entries });
  let last = 100;
  const newId = () => {
    last += 1;
    return idOf(last);
  };
  const booked = (from: number, to?: number, status = "st_open") =>
    ["booking", { tent: "", period: hours(from, to), status }] as const;
  const repaired = (from: number, to?: number) => ["repair", { tent: "", period: hours(from, to) }] as const;
  const over = { tent: "", period: lastSummer(8, 10), status: "st_open" };
  const lent = (chairs: number) => ["loan", { pool: "", chairs, period: hours(8, 10) }] as const;
  const party = { pool: "", chairs: 9, covers: 9, period: hours(9, 11) };
  /** For each case: its records, and how many are added to the count if only repairs are new, and if all entries are. */
  const cases: readonly [string, readonly (readonly [string, object])[], number, number][] = [
    ["a repair in the hour of cleaning, which nobody promised", [booked(8, 10), repaired(10, 12)], 0, 0],
    ["a repair while somebody is there", [booked(8, 10), repaired(9, 12)], 2, 2],
    ["two of three at once, which count already", [booked(8, 10), booked(9, 11), booked(11, 12)], 0, 2],
    ["one that has no end", [repaired(1), booked(300, 301)], 2, 2],
    [
      "over",
      [
        ["booking", over],
        ["booking", over],
        ["repair", over],
      ],
      0,
      0,
    ],
    ["canceled", [booked(8, 10), booked(8, 10, "st_off")], 0, 0],
    ["more chairs than there are, as before", [lent(6), lent(5)], 0, 2],
    ["as many as there are", [lent(6), lent(4)], 0, 0],
    [
      "one record by two entries",
      [["party", party], lent(2), ["dinner", { pool: "", covers: 1, period: hours(9, 10) }]],
      0,
      3,
    ],
    [
      "one seat in two spellings",
      [
        ["place", { event: "", seat: " A1" }],
        ["place", { event: "", seat: "a1" }],
      ],
      0,
      2,
    ],
    [
      "the whole event",
      [
        ["gala", { event: "" }],
        ["gala", { event: "" }],
        ["place", { event: "", seat: "a1" }],
      ],
      0,
      2,
    ],
  ];
  let [repairs, all] = [0, 0];
  for (const [name, records, ofRepairs, ofAll] of cases) {
    const thing = newId();
    const link = ["tent", "pool", "event"].find((one) => records[0]?.[1] && one in records[0][1]) ?? "";
    await add(acme, [{ collection: link, id: thing, values: link === "pool" ? { size: 10, tables: 9 } : {} }]);
    await add(
      acme,
      records.map(([collection, values]) => ({
        ...{ collection, id: newId(), values: { ...values, [link]: thing } },
      })),
    );
    [repairs, all] = [repairs + ofRepairs, all + ofAll];
    assert.deepEqual([await count(ofRepair), await count(everyEntry)], [repairs, all], name);
  }
  assert.equal(await count(everyEntry, birch), 0);

  // More things than are looked at together, and a fault among the last of them.
  const tents = Array.from({ length: 501 }, (_, index) => idOf(1_000 + index));
  await add(
    acme,
    tents.map((id) => ({ collection: "tent", id })),
  );
  const values = { tent: tents.at(-1), period: hours(8, 10) };
  await add(
    acme,
    [1, 2].map((id) => ({ collection: "repair", id: idOf(2_000 + id), values })),
  );
  assert.equal(await count(ofRepair), repairs + 2);
});

test(`${engine}: a field that comes with the entry counts with the value that each record will get`, async (t) => {
  const gone = new Set(["size", "chairs"]);
  const before: Model = {
    ...model,
    collections: model.collections.map(({ takes: _, ...one }) => ({
      ...{ ...one, fields: one.fields.filter(({ name }) => !gone.has(name)) },
    })),
  };
  const { add, others: database, tables: all } = await bookings(t, before);
  // The migration makes this collection too, and it takes chairs of the same pools.
  const tables = all.filter(({ collection }) => collection.id !== "col_visit");
  const loans = [1, 2, 3].map((id) => ({
    ...{ collection: "loan", id: idOf(10 + id), values: { pool: idOf(1), period: hours(8, 10) } },
  }));
  await add(acme, [{ collection: "pool", id: idOf(1), values: { tables: 1 } }, ...loans]);
  const count = (chairs: number) =>
    givenOutTwice(
      { database, model, tables },
      {
        ...{
          workspaceId: acme,
          entries: ["col_loan", "col_visit"].map((id) => ({ collection: app(id), entry: "tak_pool" })),
        },
        fills: [
          { collection: app("col_pool"), field: app("fld_size"), value: 10 },
          { collection: app("col_loan"), field: app("fld_chairs"), value: chairs },
        ],
      },
    );
  assert.deepEqual([await count(3), await count(4)], [0, 3]);
});
