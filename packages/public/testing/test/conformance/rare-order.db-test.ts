// Whether the rare values find a database that sorts in another way (RFC 33 rules 32 and 34, S-053.2), as in
// rare-mistakes.db-test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { foundIn } from "./support/mistakes.ts";
import { field } from "./support/rare-app.ts";

test("S-053.2: another order of texts and equal values without a second order are found", async () => {
  const { result, found } = await foundIn(field("language", "string", { max: 10 }), field("second", "integer"));
  assert.equal(result, "failed");
  assert.deepEqual(found, [
    ["Sorting", 'app: collections["ticket"].fields["language"]'],
    ["Pages", 'app: collections["ticket"].fields["second"]'],
  ]);
});
