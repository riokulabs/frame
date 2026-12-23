import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { loadPlugins } from "../../src/load/load-plugins.ts";
import { newFolder, plugin, pluginIn, type TestPlugin, writeFiles } from "../support/plugin-folders.ts";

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
      fix: "if a package is missing, install it. Otherwise correct the code if the plugin is yours, or tell its author.",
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

test("S-011.3 a bracket too many: with the file and the line if Node.js says them, or with the way to find them", async () => {
  const wrong = 'export default {\n  key: "survey",\n}};\n';
  const right = 'export default { key: "survey" };';
  const printed = async (files: Record<string, string>, module: string) => {
    const folder = newFolder();
    writeFiles(folder, { "package.json": '{ "type": "module" }', ...files });
    const problems = await problemsOf(pluginIn(folder, "survey", module));
    return problems.map(({ message, where, fix }) =>
      [message, ...where, fix].map((text) => text.replaceAll(folder, "<plugin>")),
    );
  };
  const correct =
    "if a package is missing, install it. Otherwise correct the code if the plugin is yours, or tell its author.";
  const typed = (module: string, file: string) => [
    ["survey says: Expression expected", `survey: ${module}`, `survey: file://<plugin>/${file}:3`, correct],
  ];
  const plain = [
    [
      "survey says: Unexpected token '}'\nNode.js does not say here in which file and line this is.",
      "survey: ./index.js",
      "if the plugin is yours, run this file with node, which names the file and the line: <plugin>/index.js. Otherwise tell its author.",
    ],
  ];
  assert.deepEqual(await printed({ "index.ts": wrong }, "./index.ts"), typed("./index.ts", "index.ts"));
  const imports = (file: string) => `import "./${file}";\n${right}`;
  assert.deepEqual(
    await printed({ "index.ts": imports("b.ts"), "b.ts": wrong }, "./index.ts"),
    typed("./index.ts", "b.ts"),
  );
  assert.deepEqual(await printed({ "index.js": wrong }, "./index.js"), plain);
  assert.deepEqual(await printed({ "index.js": imports("b.js"), "b.js": wrong }, "./index.js"), plain);
});

test("RFC 9 rule 47: a thrown proxy that throws when it is looked at is a problem of its plugin", async () => {
  const code = "const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); throw proxy;";
  assert.deepEqual(
    (await problemsOf(plugin(code))).map(({ message }) => message),
    ["survey says: an error that cannot be shown"],
  );
});
