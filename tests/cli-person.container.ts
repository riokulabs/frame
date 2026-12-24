import "../scripts/check/containers/in-container.ts";
// A person at a terminal. Here, because Ctrl+C is a signal, and because this is root beside files of another user.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const cli = join(import.meta.dirname, "../packages/core/cli");

/** Without an app, no command does anything. */
function appFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "cli-"));
  writeFileSync(join(folder, "app.config.json"), "{}");
  return folder;
}

/** `script` gives the program a terminal. Standard output goes into a file, so what is left are the questions. */
async function atTerminal(program: string, keys: string, folder = appFolder()) {
  const output = join(mkdtempSync(join(tmpdir(), "out-")), "stdout");
  const command = `${process.execPath} ${join(cli, program)} > ${output}`;
  const child = spawn("script", ["--quiet", "--return", "--command", command, "/dev/null"], { cwd: folder });
  let shown = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    const wasAsked = shown.includes("The name: ");
    shown += text;
    if (!wasAsked && shown.includes("The name: ")) {
      child.stdin.write(keys);
    }
  });
  const [code] = await once(child, "close");
  return { code, stdout: readFileSync(output, "utf8"), wasAsked: shown.includes("The name: ") };
}

const missing = (message: string) =>
  `error cli.missing_value\n  ${message}\n  Where: command line\n  Fix: write "--name=" and the value.\n`;

test("RFC 26 rules 11 and 12: a person is asked, and the question is not in the answer", async () => {
  assert.deepEqual(await atTerminal("test/support/asking.ts greet", "Ana\r"), {
    ...{ code: 0, stdout: "Hello Ana.\n", wasAsked: true },
  });
});

for (const [key, keys] of [
  ["Enter alone", "\r"],
  ["Ctrl+D", "\u0004"],
  ["Ctrl+C", "\u0003"],
] as const) {
  test(`RFC 26 rule 13: ${key} in place of a value ends with 3`, async () => {
    const stdout = missing('Nothing was given for "--name".');
    assert.deepEqual(await atTerminal("test/support/asking.ts greet", keys), { code: 3, stdout, wasAsked: true });
  });
}

test("RFC 26 rule 12: with --json nobody is asked, also at a terminal", async () => {
  const { code, stdout, wasAsked } = await atTerminal("test/support/asking.ts greet --json", "");
  assert.deepEqual([code, wasAsked, JSON.parse(stdout).problems[0].code], [3, false, "cli.missing_value"]);
});

test("RFC 26 rule 3: (S) root does not read the app of another user", async () => {
  // The image has no file of another user outside a home folder. For its owner, a folder does as well.
  const foreign = "/var/lib/apt/lists/auxfiles";
  assert.equal(process.getuid?.(), 0);
  assert.notEqual(statSync(foreign).uid, 0);
  const app = mkdtempSync(join(tmpdir(), "app-"));
  symlinkSync(foreign, join(app, "app.config.json"));
  const { code, stdout } = await atTerminal("dist/main.js resolve", "", app);
  assert.equal(code, 2);
  assert.match(stdout, /^error cli\.foreign_folder\n/u);
});
