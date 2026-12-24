import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const contracts = import.meta.resolve("@unpublished/contracts");

test("RFC 11 rule 44: with nothing from outside, no text of an error in a rule is shown, and the fix says how to see it", async () => {
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "access/a.ts": `import { allow, defineAttribute, defineRestriction, defineRole } from "${contracts}";
      const fail = () => { throw new Error("no access with xyzzy"); };
      export const a = defineRole("a", { grants: [allow("ticket.read", { where: () => fail() })] });
      export const b = defineAttribute("b", { from: "ticket", where: () => fail() });
      export const c = defineRestriction("ticket.read", { must: () => fail(), message: "No." });`,
  });
  const outcome = await prepareApp(folder, {}, { outside: false });
  const problems = outcome.ok ? [] : outcome.problems;
  const shown = {
    message: "This function throws an error. Its text is left out, because the secrets of the app are not read.",
    fix: "start the app to see it. Then: correct the function.",
  };
  assert.deepEqual(
    problems.map(({ message, fix }) => ({ message, fix })),
    [shown, shown, shown],
  );
  // With them, it is shown as before.
  const whole = await prepareApp(await migrated(folder), address);
  assert.deepEqual(
    (whole.ok ? [] : whole.problems).map(({ message }) => message),
    Array(3).fill("This function throws an error: no access with xyzzy"),
  );
});
