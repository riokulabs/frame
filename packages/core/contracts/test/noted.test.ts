import assert from "node:assert/strict";
import { test } from "node:test";
import { defineAction, defineHook, watchDefinitions } from "@unpublished/contracts";

test("RFC 20 rule 15: what is defined between the start and the end of watching is noted, and nothing else", () => {
  const run = async () => ({});
  const action = (name: string) => defineAction(name, { summary: "", input: {}, output: {}, risk: "low", run });
  action("a.before");
  const [stop, other] = [watchDefinitions(), watchDefinitions()];
  const first = action("a.first");
  assert.deepEqual(other(), [{ kind: "action", name: "a.first", definition: first }]);
  const hook = defineHook("app.a", { on: "a.first", at: "inside", run: async () => {} });
  const made = stop();
  action("a.after");
  assert.deepEqual(
    made.map(({ kind, name }) => [kind, name]),
    [
      ["action", "a.first"],
      ["hook", "app.a"],
    ],
  );
  assert.ok(made[0]?.definition === first && made[1]?.definition === hook);
});
