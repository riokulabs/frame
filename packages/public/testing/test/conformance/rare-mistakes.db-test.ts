// Whether the rare values find what a database does in another way (RFC 33 rules 32 and 34, S-053.2). Both setups are the same
// server. In a copy of the framework, the second one gets statements with mistakes. Those in the order are in
// rare-order.db-test.ts, because each field takes several seconds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { foundIn } from "./support/mistakes.ts";
import { field } from "./support/rare-app.ts";

test("S-053.2: capitals, a space at the end and a value that ends the process are found", async () => {
  const { result, found } = await foundIn(
    field("ends", "integer"),
    field("capital", "string", { max: 10 }),
    field("space", "string", { max: 10 }),
  );
  assert.equal(result, "failed");
  // The first field ends the process on one server. The others go on there with the same IDs, so nothing else differs.
  assert.deepEqual(found, [
    ["Comparisons", 'app: collections["ticket"].fields["capital"]'],
    ["The rare values", 'app: collections["ticket"].fields["ends"]'],
    ["Comparisons", 'app: collections["ticket"].fields["space"]'],
  ]);
});
