import assert from "node:assert/strict";
import { test } from "node:test";
import { countedOn, trackForms } from "../../src/transaction/transaction.ts";

test("S-076.4 contract waits for what a server writes over a second connection, or it would save into a column that is gone", async () => {
  const pool = { use: () => assert.fail("Nobody asks this pool.") };
  const forms = trackForms(pool, 1, () => false);
  const written = Promise.withResolvers<void>();
  const working = countedOn(pool, () => written.promise);
  const haveEnded = forms.look();
  assert.equal(haveEnded(), false);
  written.resolve();
  await working;
  assert.equal(haveEnded(), true);
});
