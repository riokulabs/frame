import assert from "node:assert/strict";
import { test } from "node:test";
import { defineAction, definePlugin, type PluginCode } from "@unpublished/contracts";

test("RFC 20 rule 49: definePlugin gives back the same object, and nonsense throws nothing", () => {
  const count = defineAction("mail.count", {
    ...{ summary: "Count", input: {}, output: {}, risk: "low" },
    run: async () => ({}),
  });
  const code: PluginCode = { key: "mail", contributes: [count] };
  assert.equal(definePlugin(code), code);
  for (const nonsense of [undefined, null, 5, []]) {
    assert.equal((definePlugin as (given: unknown) => unknown)(nonsense), nonsense);
  }
});
