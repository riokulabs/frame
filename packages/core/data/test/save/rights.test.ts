// What somebody may read of a record that was read already, without a question to the database.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Plain } from "@unpublished/conditions";
import { type NextRecord, restrictedOf } from "../../src/save/rights.ts";
import { collectionIn } from "../../src/save/save.ts";
import { idOf, model } from "./support/desk.ts";

const collection = collectionIn(model, "customer");
const [app, always] = ["app", { and: [] } as const];
const pointsHere: Plain = {
  ...{
    relation: { from: { collection: { owner: app, id: "col_ticket" }, field: { owner: app, id: "fld_customer" } } },
  },
  ...{ collection: { owner: app, id: "col_ticket" }, some: always },
};
const everyField = new Set(collection.fields.map(({ owner, id }) => `${owner}.${id}`));

function seenBy(before: Plain, more: Partial<NextRecord> = {}, { never = false, sides = 1 } = {}) {
  const parts = [{ before, fields: everyField }];
  const rule = { never, sides: Array.from({ length: sides }, () => ({ parts })), must: [], where: before, params: {} };
  const record = { collection, id: idOf(1), system: {}, filled: [], ...more };
  return restrictedOf({ ruleOf: () => rule as never }, [], record);
}

test("(S) whether others point to a record that is there is asked of the database, and never answered with no", () => {
  assert.equal(seenBy(pointsHere, { wasThere: true }), "not known");
  assert.equal(seenBy(pointsHere), undefined); // Nobody can point to a new one yet.
  assert.deepEqual(seenBy(always, { wasThere: true }), new Set());
});

test("(S) a rule that fits nobody shows nothing, also if there is nobody whom it could be asked about", () => {
  assert.equal(seenBy(always, { wasThere: true }, { never: true, sides: 0 }), undefined);
});
