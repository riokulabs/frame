// Rare values in each field of the example, such as an emoji, are saved and found the same on PostgreSQL and on MariaDB.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkConformance } from "@unpublished/testing";

test("rare values of the example are saved and found the same on both databases", async (t) => {
  process.env["PAYMENT_KEY"] = "only-for-this-test"; // The example does not start without one.
  // The tests of the example are compared in a file of their own: both together take longer than one file may.
  const none = mkdtempSync(join(tmpdir(), "no-tests-"));
  t.after(() => rmSync(none, { recursive: true }));
  const { problems, untested, setups, tried } = await checkConformance(
    join(import.meta.dirname, "../examples/invoicing"),
    { tests: none },
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(
    untested.map(({ name }) => name),
    ["the author's tests"],
  );
  assert.deepEqual(setups.flatMap((setup) => (setup.tried ? [setup.name] : [])).sort(), ["mariadb", "postgres"]);
  assert.equal(tried.collections, 4);
});
