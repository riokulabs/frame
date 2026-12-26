import "../scripts/check/containers/in-container.ts";
// A person at a terminal. Here, because Ctrl+C is a signal, and because this is root beside files of another user.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
async function atTerminal(program: string, keys: string, folder = appFolder(), question = "The name: ") {
  const output = join(mkdtempSync(join(tmpdir(), "out-")), "stdout");
  const command = `${process.execPath} ${join(cli, program)} > ${output}`;
  const child = spawn("script", ["--quiet", "--return", "--command", command, "/dev/null"], { cwd: folder });
  let shown = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    const wasAsked = shown.includes(question);
    shown += text;
    if (!wasAsked && shown.includes(question)) {
      child.stdin.write(keys);
    }
  });
  const [code] = await once(child, "close");
  return { code, stdout: readFileSync(output, "utf8"), wasAsked: shown.includes(question) };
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

test("(S) RFC 26 rule 29: only what somebody typed counts as the name, and Ctrl+C or Ctrl+D is none", async () => {
  for (const [keys, typed] of [
    ["desk@localhost:5432\r", "desk@localhost:5432"],
    ["\r", ""],
    ["\u0003", ""],
    ["\u0004", ""],
  ] as const) {
    const { stdout, wasAsked } = await atTerminal("test/support/asking.ts finish", keys, appFolder(), "The database: ");
    assert.deepEqual([stdout, wasAsked], [`Typed "${typed}".\n`, true], JSON.stringify(keys));
  }
});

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
  const { code, stdout } = await atTerminal("dist/command.js resolve", "", app);
  assert.equal(code, 2);
  assert.match(stdout, /^error cli\.foreign_folder\n/u);
});

for (const [answer, code] of [
  ["yes", 0],
  ["y", 3],
] as const) {
  test(`RFC 26 rule 8: a loss is asked for, and "${answer}" ends with ${code}`, async () => {
    const app = mkdtempSync(join(tmpdir(), "app-"));
    mkdirSync(join(app, "schema"));
    writeFileSync(join(app, "app.config.json"), '{ "app": "helpdesk", "plugins": [] }');
    const field = (name: string) => ({ id: `fld_${name}`, name, type: "text", personal: true });
    const write = (...fields: object[]) =>
      writeFileSync(
        join(app, "schema/ticket.json"),
        JSON.stringify({
          ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", title: "subject" },
          fields: [{ ...field("subject"), type: "string", max: 200, required: true }, ...fields],
        }),
      );
    const run = (...args: string[]) =>
      assert.equal(spawnSync(process.execPath, [join(cli, "dist/command.js"), ...args], { cwd: app }).status, 0);
    write(field("note"));
    run("resolve");
    run("migrate", "plan");
    run("migrate", "finish", "--name=first");
    write();
    const asked = await atTerminal("dist/command.js migrate plan", `${answer}\r`, app, 'Write "yes" to agree: ');
    assert.deepEqual([asked.code, asked.wasAsked], [code, true]);
    const { changes } = JSON.parse(readFileSync(join(app, "migrations/next.json"), "utf8"));
    assert.equal(changes[0].confirmed, code === 0 ? true : undefined);
  });
}
