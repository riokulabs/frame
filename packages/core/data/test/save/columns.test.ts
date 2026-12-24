// What the check of a value takes can also be brought into the columns of its table (RFC 14 rule 45, RFC 17 rule 9).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Table } from "@unpublished/database";
import { checkValue } from "@unpublished/schema";
import { columnsOf } from "../../src/save/columns.ts";

const field = { id: "fld_at", owner: "app", name: "at", type: "zonedDatetime", required: true } as const;
const column = { field, type: "", required: true } as const;
const table: Table = {
  ...{ name: "app_day", collection: { id: "col_day", owner: "app" }, keys: [] },
  columns: [
    { ...column, name: "at_local", form: "localDatetime" },
    { ...column, name: "at_zone", form: "text" },
    { ...column, name: "at_utc", form: "datetime" },
  ],
};
/** In the year 1000, America/Metlakatla is furthest ahead and Asia/Manila furthest behind. */
const zones = [...Intl.supportedValuesOf("timeZone"), "Etc/GMT-14", "Etc/GMT+12", "EST", "US/Pacific"];
/** `Intl` knows them, and `Temporal` does not. */
const oldNames = ["PST", "IST", "JST", "CST", "ACT", "VST"];
const days = ["1000-01-02T00:00:00", "2026-03-29T02:30:00", "9999-12-30T23:59:59"];
const tooFar = ["1000-01-01T00:00:00", "9999-12-31T23:59:59"];

test("a time with a zone that is taken can be saved, in every zone and on the first and last day", () => {
  assert.ok(zones.includes("America/Metlakatla") && zones.includes("Asia/Manila"));
  for (const zone of [...zones, ...oldNames]) {
    for (const local of [...days, ...tooFar]) {
      const value = { local, zone };
      const isTaken = zones.includes(zone) && days.includes(local);
      assert.equal(checkValue(field, value).ok, isTaken, `${local} ${zone}`);
      if (isTaken) {
        assert.deepEqual(Object.keys(columnsOf(table, [{ field, value }])), ["at_local", "at_zone", "at_utc"]);
      }
    }
  }
});
