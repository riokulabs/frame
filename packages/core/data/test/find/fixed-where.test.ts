// A filter that is asked again and again: what the code does with its own objects afterwards changes nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lte, oneOf, startOf } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { askedIn, fixedWhere } from "../../src/find/find.ts";
import { modelOf, text } from "../delete/support/models.ts";

const fee: Field = { ...{ owner: "app", id: "fld_fee", name: "fee" }, type: "money", required: false };
const model = modelOf({ ticket: [text("title"), text("team"), fee] });
const [today, tomorrow] = ["2026-12-23T10:00:00.000Z", "2026-12-24T10:00:00.000Z"];
const asked = (where: unknown, now = today) => askedIn({ model, from: "ticket", now }, where);

test("(S) it asks the same as at the beginning, also if the code changes its filter later", () => {
  const titles = ["a"];
  const short: Record<string, unknown> = { title: oneOf(titles) };
  const long = { and: [{ field: "title", op: "eq", value: "a" }] };
  const [ofShort, ofLong] = [fixedWhere(model, "ticket", short), fixedWhere(model, "ticket", long)];
  const before = [asked(ofShort), asked(ofLong)];
  assert.deepEqual(before, [asked({ title: oneOf(["a"]) }), asked({ title: "a" })]);
  titles.push("b");
  short["team"] = "red";
  long.and.push({ field: "team", op: "eq", value: "red" });
  assert.deepEqual(
    [ofShort, ofLong].map((where) => asked(structuredClone(where))),
    before,
  );
  assert.deepEqual([asked(ofShort), asked(ofLong)], before);
});

test("(S) a comparison with today is another one tomorrow, and one without a time is not", () => {
  const [moving, still] = [{ createdAt: lte(startOf("day")) }, { fee: lte({ amount: "5.00", currency: "EUR" }) }].map(
    (where) => fixedWhere(model, "ticket", where),
  );
  assert.notEqual(asked(moving), asked(moving, tomorrow));
  assert.match(String(asked(moving, tomorrow)), /2026-12-24T00:00/u);
  assert.equal(asked(still), asked(still, tomorrow));
  assert.match(String(asked(still)), /5\.0+.*EUR|EUR.*5\.0+/u);
});

test("(S) what is no filter does not become one", () => {
  assert.deepEqual([fixedWhere(model, "ticket", null), asked(null)], [null, undefined]);
  assert.equal(asked(fixedWhere(model, "ticket", {})), undefined);
  assert.throws(() => fixedWhere(model, "ticket", { title: undefined }), TypeError);
  assert.throws(
    () => fixedWhere(model, "ticket", { and: [{ field: "title", op: "eq", value: undefined }] }),
    TypeError,
  );
});
