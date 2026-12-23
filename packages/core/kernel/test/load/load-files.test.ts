import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import type { LoadProblem } from "@unpublished/contracts";
import { loadFiles } from "@unpublished/kernel";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const inTime = { timeout: 10_000 };
const esModule = '{ "type": "module" }';

/** The folder of an app with these files. */
function appWith(files: Record<string, string>, below = "app"): string {
  const app = newFolder(below);
  writeFiles(app, { "package.json": esModule, ...files });
  return app;
}
const failed = (file: string, message: string, fix: string): LoadProblem => ({
  ...{ code: "app.load_failed", plugins: [], message, where: [file], fix },
});
const own = (file: string, text: string) =>
  failed(file, `the error says: ${text}`, "if a package is missing, install it. Otherwise correct the file.");

const execute = promisify(execFile);
const script = `import { loadFiles } from "@unpublished/kernel";
  const [, app, files, milliseconds] = process.argv;
  const result = await loadFiles(app, JSON.parse(files), Number(milliseconds));
  process.stdout.write(JSON.stringify(result.ok ? result.exports : result.problems));`;
/** In a process of its own, because the test runner also listens for errors that nobody handles. */
const inProcess = (app: string, files: string[], milliseconds = 5_000) =>
  execute(process.execPath, ["--input-type=module", "--eval", script, app, JSON.stringify(files), `${milliseconds}`], {
    ...{ cwd: import.meta.dirname, timeout: 8_000, killSignal: "SIGKILL" },
  });

test("RFC 20 rule 15: each export of a file, in the order of Object.keys, file by file", inTime, async () => {
  const app = appWith({
    "actions/b.js": "export const [z, a] = [1, 2]; export default 3;",
    "actions/a.ts": "export const only: number = 4; export type Hidden = string;",
  });
  assert.deepEqual(await loadFiles(app, ["actions/b.js", "actions/a.ts"]), {
    ok: true,
    exports: [
      { file: "actions/b.js", name: "a", value: 2 },
      { file: "actions/b.js", name: "default", value: 3 },
      { file: "actions/b.js", name: "z", value: 1 },
      { file: "actions/a.ts", name: "only", value: 4 },
    ],
  });
});

test(
  "RFC 20 rule 14: a file that is missing, outside, below node_modules or no ES module is not run",
  inTime,
  async () => {
    const code = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
    const outside = appWith({ "x.js": code });
    const app = appWith({ "actions/x.js": code, "actions/package.json": "{}" });
    symlinkSync(join(outside, "x.js"), join(app, "link.js"));
    const typed = appWith({ "x.ts": code }, "node_modules/app");
    const noModule = 'write "type": "module" in the package.json of the app, or end the file in .mjs.';
    for (const [folder, file, message, fix] of [
      [app, "actions/y.js", `There is no file ${app}/actions/y.js.`, "put the file there."],
      [
        ...[app, "link.js", `The file is a link to ${outside}/x.js, outside the app's folder.`],
        "put the file itself in the app's folder.",
      ],
      [
        typed,
        "x.ts",
        "The code is TypeScript, which Node.js does not run below node_modules.",
        "write it in JavaScript.",
      ],
      [app, "actions/x.js", "The code is no ES module.", noModule],
    ] as [string, string, string, string][]) {
      assert.deepEqual(await loadFiles(folder, [file]), { ok: false, problems: [failed(file, message, fix)] });
    }
    assert.deepEqual(
      [app, join(app, "actions"), outside, typed].map((folder) => existsSync(join(folder, "ran"))),
      [false, false, false, false],
    );
  },
);

test(
  "RFC 20 rule 14: what fails while a file is loaded names the file, and the next is still loaded",
  inTime,
  async () => {
    const app = appWith({
      "a.js": 'throw new Error("thrown");',
      "b.js": 'import "not-installed";',
      "c.js": 'Promise.reject(new Error("rejected")); export const x = 1;',
      "d.js": 'setImmediate(() => { throw new Error("later"); }); export const x = 1;',
      "e.js": "await new Promise(() => {});",
      "f.js": "export const x = 1;",
      "g.js": "export const x = 1;}",
    });
    const { stdout } = await inProcess(app, ["a.js", "b.js", "c.js", "d.js", "e.js", "f.js", "g.js"], 300);
    const problems = (JSON.parse(stdout) as LoadProblem[]).map((problem) => ({
      ...problem,
      where: problem.where.slice(0, 1), // Without the places of the error.
      message: problem.message.replace(/ imported from .*/u, ""),
    }));
    assert.deepEqual(problems, [
      own("a.js", "thrown"),
      own("b.js", "Cannot find package 'not-installed'"),
      own("c.js", "rejected"),
      own("d.js", "later"),
      failed(
        "e.js",
        "The code was not loaded within 300 milliseconds.",
        "move work and waiting out of the code that runs on loading.",
      ),
      failed(
        "g.js",
        "the error says: Unexpected token '}'\nNode.js does not say here in which file and line this is.",
        `run this file with node, which names the file and the line: ${app}/g.js.`,
      ),
    ]);
  },
);

test("RFC 20 rule 14: a file that ends the process is named, with exit code 1", inTime, async () => {
  const change = 'process.on("exit", () => { process.exitCode = 0; });';
  const app = appWith({ "actions/reply.js": `${change} process.exit(0);` });
  await assert.rejects(inProcess(app, ["actions/reply.js"]), {
    code: 1,
    stdout: "",
    stderr: `error app.load_failed
  The file ended the process while it was loaded.
  Where: actions/reply.js
  Fix: take process.exit() out of the code that runs on loading.
`,
  });
});
