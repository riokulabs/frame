import assert from "node:assert/strict";
import { test } from "node:test";
import { RaisedDataError } from "@unpublished/data";

test("an error for whoever asked has a code, and the fields only when there are some", () => {
  const { code, message, fields } = new RaisedDataError("access.field_denied", "You may not write this field.", [
    "billing",
  ]);
  assert.deepEqual([code, message, fields], ["access.field_denied", "You may not write this field.", ["billing"]]);
  assert.deepEqual(new RaisedDataError("access.denied", "You may not do this.").fields, []);
});
