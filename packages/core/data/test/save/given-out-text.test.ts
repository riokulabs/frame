// A text that is given out once, such as a seat, has one form that everybody sees.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import { changeOf, contentOf } from "../../src/save/content.ts";
import { link, modelOf, text } from "../delete/support/models.ts";

const ref = (id: string) => ({ owner: "app", id });
const [place] = modelOf({ place: [link("event", "event", "unlink"), text("seat"), text("note")] }).collections;
const collection = {
  ...place,
  takes: [{ id: "tak_seat", thing: ref("fld_event"), value: ref("fld_seat") }],
} as Collection;
const refused = {
  ...{ code: "input.invalid", fields: ["seat"] },
  message: "seat: Expected: a text that is not empty and has no white space around it.",
};

test("a seat with white space around it, or of nothing that anybody sees, is refused, and any other text is not", () => {
  for (const seat of [" A12", "A12 ", "A12\n", "\u00a0A12", "", " ", "\u0301"]) {
    assert.throws(() => contentOf(collection, { seat }), refused, JSON.stringify(seat));
    assert.throws(() => changeOf(collection, { seat }), refused, JSON.stringify(seat));
    contentOf(collection, { seat: "A 12", note: seat });
  }
  contentOf(collection, {});
  changeOf(collection, { seat: null });
  // What the schema gives to everybody who gives nothing.
  const fields = collection.fields.map((one) => (one.id === "fld_seat" ? ({ ...one, default: " A12" } as Field) : one));
  assert.throws(() => contentOf({ ...collection, fields }, {}), refused);
});
