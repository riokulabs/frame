// The tests of the example get the same answers on PostgreSQL and on MariaDB.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lockApp } from "@unpublished/kernel";
import { checkConformance } from "@unpublished/testing";

test("the tests of the example get the same answers on both databases", async (t) => {
  process.env["PAYMENT_KEY"] = "only-for-this-test"; // The example does not start without one.
  // These tests load the example themselves. This app has no field, so no time goes to rare values: they have a file of their own.
  const app = mkdtempSync(join(tmpdir(), "no-fields-"));
  t.after(() => rmSync(app, { recursive: true }));
  writeFileSync(join(app, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(join(app, "app.config.json"), JSON.stringify({ app: "empty", plugins: [] }));
  await lockApp(app);
  const { problems, untested, testsNotCompared, setups, tried } = await checkConformance(app, {
    tests: join(import.meta.dirname, "../examples/invoicing/tests"),
  });
  assert.deepEqual([problems, untested], [[], []]);
  // One test sends an invoice twice at the same moment, so either call can be the first.
  assert.deepEqual(
    testsNotCompared?.map(({ tests }) => tests),
    [1],
  );
  assert.deepEqual(setups.flatMap((setup) => (setup.tried ? [setup.name] : [])).sort(), ["mariadb", "postgres"]);
  assert.ok(tried.requests > 0);
});
