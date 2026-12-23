import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { loadPlugins } from "../../src/load/load-plugins.ts";
import { plugin, type TestPlugin } from "../support/plugin-folders.ts";

const where = "survey: ./index.js";

async function problemsOf(item: TestPlugin): Promise<LoadProblem[]> {
  const result = await loadPlugins([item], () => false);
  return result.ok ? [] : result.problems;
}

test("RFC 11 rule 30: shows where the plugin's own error comes from, and its cause", async () => {
  const item = plugin('throw new Error("x", { cause: new Error("y") });');
  const file = `file://${item.folder}/index.js`;
  assert.deepEqual(await problemsOf(item), [
    {
      code: "plugin.load_failed",
      plugins: ["survey"],
      message: "survey says: x\nThe cause: survey says: y",
      where: [where, `survey: ${file}:1:7`, `survey: ${file}:1:31`],
      fix: "if a package is missing, install it. Otherwise tell the plugin's author.",
    },
  ]);
});

test("S-014.1 refuses a start and a stop that are no functions", async () => {
  for (const [code, name] of [
    ['export default { key: "survey", start: true };', "start"],
    ['export default { key: "survey", start() {}, stop: null };', "stop"],
  ] as const) {
    assert.deepEqual(await problemsOf(plugin(code)), [
      {
        code: "plugin.load_failed",
        plugins: ["survey"],
        message: `"${name}" in the code is no function.`,
        where: [where],
        fix: "the plugin's author has to write it as a function, or leave it out.",
      },
    ]);
  }
  assert.deepEqual(await problemsOf(plugin('export default { key: "survey", start() {}, stop: undefined };')), []);
});
