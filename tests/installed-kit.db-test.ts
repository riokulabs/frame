// Both tests of the kit look at an app that `create` has made, from the packages as people install them.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { created } from "./support/newcomer.ts";

const kit = `import { checkConformance, checkLeaks, showTestReport } from "@riokulabs/frame/testing";
for (const check of [checkConformance, checkLeaks]) {
  const report = await check(import.meta.dirname);
  // Conformance never says "passed" here, because only one of the two databases is there.
  const isGood = report.problems.length + report.untested.length === 0 && report.tried.requests > 0;
  console.log(isGood ? "nothing wrong" : showTestReport(report));
}
`;

test("the kit from the packed packages finds nothing wrong in a new app", async (t) => {
  const { newcomer, commands } = await created(t);
  // The kit makes its own databases, and needs no app that runs.
  await newcomer.preparesApp(commands);
  // A part that loads in another order would show here.
  await writeFile(join(newcomer.app, "kit.mjs"), kit);
  assert.equal(await newcomer.inApp("node kit.mjs"), "nothing wrong\nnothing wrong\n");
});
