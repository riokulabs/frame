import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { atEnd } from "./at-end.ts";

test("what was opened last is closed first, and a step that fails keeps no other from running", async () => {
  const hooks: (() => Promise<void>)[] = [];
  const t = { after: (hook: () => Promise<void>) => hooks.push(hook) } as unknown as TestContext;
  const ran: string[] = [];
  const failing = new Error("a transaction is open");
  atEnd(t, () => ran.push("database"));
  atEnd(t, () => Promise.reject(failing));
  atEnd(t, () => ran.push("app"));
  assert.equal(hooks.length, 1);
  await assert.rejects(async () => hooks[0]?.(), failing);
  assert.deepEqual(ran, ["app", "database"]);
});
