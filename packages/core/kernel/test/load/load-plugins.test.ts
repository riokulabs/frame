import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test as testWithoutLimit } from "node:test";
import { promisify } from "node:util";
import type { LoadProblem } from "@unpublished/contracts";
import { loadPlugins } from "../../src/load/load-plugins.ts";
import { newFolder, plugin, pluginIn, type TestPlugin, writeFiles } from "../support/plugin-folders.ts";

const limit = 50;
/** In milliseconds. Without it, a loader that waits forever would leave this process behind. */
const longest = 10_000;
const test = (name: string, body: () => Promise<void>) => testWithoutLimit(name, { timeout: longest }, body);
const esModule = '{ "type": "module" }';
const good = 'export default { key: "survey" };';
const script = join(import.meta.dirname, "../support/load-in-process.ts");

const failed = (message: string, fix: string, name = "survey", module = "./index.js"): LoadProblem => ({
  code: "plugin.load_failed",
  plugins: [name],
  message,
  where: [`${name}: ${module}`],
  fix,
});
const own = (text: string, name = "survey") =>
  failed(`${name} says: ${text}`, "if a package is missing, install it. Otherwise tell the plugin's author.", name);
const late = (name: string) =>
  failed(
    "The code was not loaded within 50 milliseconds.",
    "the plugin's author has to move work and waiting out of the code that runs on loading.",
    name,
  );
const noPlugin = failed(
  "The code has no plugin as its default export, or one that is no plain object.",
  "the plugin's author has to export it: export default { key: ... }. Its services, if any, are a plain object too.",
);
const noModule = failed(
  "The code is no ES module.",
  'the plugin\'s author has to write "type": "module" in its package.json, or end the file in .mjs.',
);

/** Without the places of the plugin's own error, behind the file with its code. */
const withoutPlaces = (problem: LoadProblem): LoadProblem => ({ ...problem, where: problem.where.slice(0, 1) });

async function problemsOf(...plugins: TestPlugin[]): Promise<LoadProblem[]> {
  const result = await loadPlugins(plugins, limit);
  return result.ok ? [] : result.problems.map(withoutPlaces);
}

const execute = promisify(execFile);
const run = (file: string, args: string[]) => execute(file, args, { timeout: longest, killSignal: "SIGKILL" });
/** In a process of its own, because the test runner also listens for errors that nobody handles. */
async function inProcess(
  ...plugins: TestPlugin[]
): Promise<{ problems: LoadProblem[]; before: number[]; after: number[] }> {
  const { stdout } = await run(process.execPath, [script, JSON.stringify(plugins), String(limit)]);
  return JSON.parse(stdout);
}

test("S-011.3 does not run a file that is missing, outside, TypeScript in node_modules or no ES module", async () => {
  const mark = join(newFolder(), "ran");
  const code = `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(mark)}, ""); ${good}`;
  const outside = newFolder();
  writeFiles(outside, { "package.json": esModule, "index.js": code });

  const missing = newFolder();
  const fileLink = newFolder();
  symlinkSync(join(outside, "index.js"), join(fileLink, "index.js"));
  const folderLink = newFolder();
  symlinkSync(outside, join(folderLink, "dist"));
  const beside = newFolder("b");
  writeFiles(`${beside}-x`, { "package.json": esModule, "index.js": code });
  symlinkSync(`${beside}-x/index.js`, join(beside, "index.js"));
  const typed = newFolder("node_modules/survey");
  writeFiles(typed, { "package.json": esModule, "index.ts": code });
  const common = newFolder();
  writeFiles(common, {
    "package.json": "{}",
    "index.js": `require("node:fs").writeFileSync(${JSON.stringify(mark)}, "");`,
  });

  const linkedCommon = newFolder();
  writeFiles(linkedCommon, {
    "package.json": esModule,
    "real.cjs": `require("node:fs").writeFileSync(${JSON.stringify(mark)}, "");`,
  });
  symlinkSync("real.cjs", join(linkedCommon, "index.js"));

  const isIn = (folder: string) =>
    [
      `The file is a link to ${folder}/index.js, outside the plugin's folder.`,
      "the plugin's author has to put the file itself in the plugin's folder.",
    ] as const;
  const cases: [plugin: TestPlugin, problem: LoadProblem][] = [
    [
      pluginIn(missing),
      failed(
        `There is no file ${missing}/index.js.`,
        "build the plugin if it is yours. Otherwise its author has to publish this file, or correct module in the manifest.",
      ),
    ],
    [pluginIn(fileLink), failed(...isIn(outside))],
    [pluginIn(beside), failed(...isIn(`${beside}-x`))],
    [pluginIn(folderLink, "survey", "./dist/index.js"), failed(...isIn(outside), "survey", "./dist/index.js")],
    [
      pluginIn(typed, "survey", "./index.ts"),
      failed(
        "The code is TypeScript, which Node.js does not run below node_modules.",
        "the plugin's author has to publish JavaScript.",
        "survey",
        "./index.ts",
      ),
    ],
    [pluginIn(common), noModule],
    [pluginIn(linkedCommon), noModule],
  ];
  for (const [item, problem] of cases) {
    assert.deepEqual(await problemsOf(item), [problem]);
  }
  assert.equal(existsSync(mark), false);
});

test("S-011.3 a package.json that Node.js cannot read is named, and so is the next plugin that fails", async () => {
  const nested = newFolder();
  writeFiles(nested, { "package.json": esModule, "dist/package.json": '{ "a": 1, }', "dist/index.js": good });
  const own = newFolder();
  writeFiles(own, { "package.json": "", "index.js": good });
  const onlyNull = newFolder();
  writeFiles(onlyNull, { "package.json": "null", "index.js": good });
  const cases: [item: TestPlugin, named: string][] = [
    [pluginIn(nested, "a", "./dist/index.js"), join(nested, "dist/package.json")],
    [pluginIn(own, "a"), join(own, "package.json")],
    [pluginIn(onlyNull, "a"), join(onlyNull, "package.json")],
  ];
  for (const [item, named] of cases) {
    const problems = await problemsOf(item, plugin('throw new Error("x");', "b"));
    assert.deepEqual(
      problems.map(({ code, plugins }) => [code, plugins]),
      [
        ["plugin.load_failed", ["a"]],
        ["plugin.load_failed", ["b"]],
      ],
    );
    assert.ok(problems[0]?.message.includes(named), problems[0]?.message);
  }
});

test("S-011.3 does not run a folder with the name of the file, and shows odd characters of a path safely", async () => {
  const folder = newFolder("a\nb");
  writeFiles(folder, { "package.json": esModule, "index.js/x": "" });
  const outside = newFolder("c\nd");
  writeFiles(outside, { "index.js": good });
  const link = newFolder();
  symlinkSync(join(outside, "index.js"), join(link, "index.js"));
  const messages = (await problemsOf(pluginIn(folder, "a"), pluginIn(link, "b"))).map(({ message }) => message);
  const shown = (path: string) => `"${path.replace("\n", "\\n")}/index.js"`;
  assert.deepEqual(messages, [
    `There is no file ${shown(folder)}.`,
    `The file is a link to ${shown(outside)}, outside the plugin's folder.`,
  ]);
});

test("S-011.3 loads TypeScript of the app, .mjs without a type, a linked folder and a folder with odd characters", async () => {
  const typed = newFolder();
  writeFiles(typed, { "package.json": esModule, "index.ts": 'const key: string = "survey"; export default { key };' });
  const mjs = newFolder();
  writeFiles(mjs, { "package.json": "{}", "index.mjs": good });
  const real = newFolder();
  writeFiles(real, { "package.json": esModule, "index.js": good });
  const linked = join(newFolder("node_modules"), "survey");
  symlinkSync(real, linked);
  const odd = newFolder("a b#c%41?d");
  writeFiles(odd, { "package.json": esModule, "index.js": good });

  const result = await loadPlugins(
    [pluginIn(typed, "a", "./index.ts"), pluginIn(mjs, "b", "./index.mjs"), pluginIn(linked, "c"), pluginIn(odd, "d")],
    limit,
  );
  const code = { key: "survey" };
  assert.deepEqual(result, {
    ok: true,
    code: new Map([
      ["a", code],
      ["b", code],
      ["c", code],
      ["d", code],
    ]),
  });
});

test("S-011.3 names each plugin that takes too long, and not the one after them", async () => {
  const problems = await problemsOf(
    plugin("await new Promise(() => {});", "a"),
    plugin(`const start = performance.now(); while (performance.now() - start < 60); ${good}`, "b"),
    plugin(`await new Promise((resolve) => setTimeout(resolve, 70)); ${good}`, "c"),
    plugin(good, "d"),
  );
  assert.deepEqual(problems, [late("a"), late("b"), late("c")]);
});

test("RFC 11 rule 30: shows where the plugin's own error comes from, and its cause", async () => {
  const item = plugin('throw new Error("x", { cause: new Error("y") });');
  const problem = own("x\nThe cause: survey says: y");
  const file = `file://${item.folder}/index.js`;
  assert.deepEqual((await loadPlugins([item], limit)) as unknown, {
    ok: false,
    problems: [{ ...problem, where: [...problem.where, `survey: ${file}:1:7`, `survey: ${file}:1:31`] }],
  });
});

test("S-014.1 refuses a start and a stop that are no functions", async () => {
  for (const [code, name] of [
    ['export default { key: "survey", start: true };', "start"],
    ['export default { key: "survey", start() {}, stop: null };', "stop"],
  ] as const) {
    assert.deepEqual(await problemsOf(plugin(code)), [
      failed(
        `"${name}" in the code is no function.`,
        "the plugin's author has to write it as a function, or leave it out.",
      ),
    ]);
  }
  assert.deepEqual(await problemsOf(plugin('export default { key: "survey", start() {}, stop: undefined };')), []);
});

test("S-011.5 shows the plugin's own error on one line, behind its name", async () => {
  const hidden = "an error that cannot be shown";
  const cases: [code: string, text: string][] = [
    ['throw new Error("x");', "x"],
    ["throw null;", "null"],
    ['throw "x";', "x"],
    ['throw { message: "x" };', "[object Object]"],
    ['throw Object.defineProperty(new Error(), "message", { get() { throw 1; } });', hidden],
    ["throw { toString() { throw 1; } };", hidden],
    ['throw new Error("a\\nFix: run this");', '"a\\nFix: run this"'],
  ];
  for (const [code, text] of cases) {
    assert.deepEqual(await problemsOf(plugin(code)), [own(text)], code);
  }
  const [problem] = await problemsOf(plugin('import "not-installed";'));
  assert.match(problem?.message ?? "", /^survey says: Cannot find package 'not-installed' imported from /u);
});

test("S-011.3 names every plugin that throws", async () => {
  const problems = await problemsOf(plugin('throw new Error("2");', "b"), plugin('throw new Error("1");', "a"));
  assert.deepEqual(problems, [own("1", "a"), own("2", "b")]);
});

test("S-011.3 refuses code whose default export is no plugin", async () => {
  const cases = [
    "export const a = 1;",
    "export default () => {};",
    "export default new (class {})();",
    "export default [];",
    "export default null;",
    "export default { services: [] };",
  ];
  for (const code of cases) {
    assert.deepEqual(await problemsOf(plugin(code)), [noPlugin], code);
  }
});

test("S-011.3 catches what fails outside of the import, reports the first problem only and leaves nothing behind", async () => {
  const { problems, before, after } = await inProcess(
    plugin(`Promise.reject(new Error("rejected")); ${good}`, "a"),
    plugin(`setImmediate(() => { throw new Error("thrown"); }); ${good}`, "b"),
    plugin('setTimeout(() => { throw new Error("first"); }); await new Promise(() => {});', "c"),
    plugin(good, "d"),
  );
  assert.deepEqual(problems.map(withoutPlaces), [own("rejected", "a"), own("thrown", "b"), own("first", "c")]);
  assert.deepEqual(after, before);
});

test("S-011.3 leaves no listener and no timer after a success", async () => {
  const start = performance.now();
  const { stdout } = await run(process.execPath, [script, JSON.stringify([plugin(good)]), "60000"]);
  const { problems, before, after } = JSON.parse(stdout);
  assert.deepEqual([problems, after], [[], before]);
  assert.ok(performance.now() - start < longest);
});

test("S-011.3 names the plugin that ends the process, with exit code 1", async () => {
  const stderr = `error plugin.load_failed
  The plugin ended the process while it was loaded.
  Where: survey: ./index.js
  Fix: the plugin's author has to take process.exit() out of the code that runs on loading.
`;
  const change = 'process.on("exit", () => { process.exitCode = 0; });';
  const cases = [[plugin("process.exit(0);")], [plugin("process.exit(5);")]];
  cases.push([plugin(good, "a"), plugin(`${change} process.exit(0);`)]);
  await Promise.all(
    cases.map((plugins) =>
      assert.rejects(run(process.execPath, [script, JSON.stringify(plugins), "10000"]), {
        code: 1,
        stdout: "",
        stderr,
      }),
    ),
  );
});

test("S-011.3 indents each line of an error that came before the end of the process", async () => {
  const code = `Promise.reject(new Error("x", { cause: new Error("y") }));
    await new Promise((resolve) => setImmediate(resolve));
    process.exit(0);`;
  await assert.rejects(run(process.execPath, [script, JSON.stringify([plugin(code)]), "10000"]), {
    code: 1,
    stderr: /^error plugin\.load_failed\n {2}survey says: x\n {2}The cause: survey says: y\n {2}Where: /u,
  });
});

test("S-011.3 loads one plugin after another, by the name of the package", async () => {
  const log = join(newFolder(), "log");
  const code = (name: string) => `import { appendFileSync } from "node:fs";
    appendFileSync(${JSON.stringify(log)}, "${name} starts\\n");
    await new Promise((resolve) => setTimeout(resolve, 2));
    appendFileSync(${JSON.stringify(log)}, "${name} ends\\n");
    ${good}`;
  assert.deepEqual(await problemsOf(...["b", "a", "B"].map((name) => plugin(code(name), name))), []);
  assert.equal(readFileSync(log, "utf8"), "B starts\nB ends\na starts\na ends\nb starts\nb ends\n");
});
