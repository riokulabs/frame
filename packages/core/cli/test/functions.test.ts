// What no command can show yet, because only the commands that come later need it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { asJson, exitCodeOf, failed } from "../src/answer.ts";
import { type Command, readCall } from "../src/options.ts";
import { program } from "../src/program.ts";

const problem = (code: string) => ({ code, where: [], message: "m", fix: "lock the app." });

test("the name of the program is that of identity.json", () => {
  const { command } = JSON.parse(readFileSync(new URL("../../../../identity.json", import.meta.url), "utf8"));
  assert.equal(program, command);
});

test("RFC 26 rule 6: each code has its exit code, and one of a package below has 1", () => {
  const codes = {
    2: ["cli.unknown_command", "cli.unknown_option", "cli.invalid_value", "cli.wrong_target", "cli.foreign_folder"],
    3: ["cli.missing_value", "cli.sign_in_required"],
    1: [
      "cli.production_target",
      "cli.busy",
      "cli.table_in_use",
      "cli.folder_not_empty",
      "cli.file_exists",
      "cli.not_ignored",
      "cli.internal_error",
      "app.x",
    ],
  };
  for (const [exitCode, listed] of Object.entries(codes)) {
    for (const code of listed) {
      assert.equal(exitCodeOf(failed([problem(code)])), Number(exitCode), code);
    }
  }
});

test("the repair of a package below names the command that comes next", () => {
  const fixes = failed([problem("app.lock_missing"), problem("app.not_known")]).problems.map(({ fix }) => fix);
  assert.deepEqual(fixes, ['lock the app. The command: "fw-dev resolve".', "lock the app."]);
});

test("RFC 26 rule 9: a character that a terminal could obey is a code in the JSON, and reads as it was", () => {
  const answer = { ok: true, result: "\u009b2J\u202e\u{e0041}", problems: [] };
  const text = asJson(answer);
  assert.equal(text, '{"ok":true,"result":"\\u009b2J\\u202e\\udb40\\udc41","problems":[]}\n');
  assert.deepEqual(JSON.parse(text), answer);
});

const made = (name: string): Command => ({
  ...{ name, about: [], options: { answers: { type: "string", help: "" } } },
  run: async () => failed([]),
  inWords: () => [],
});
const two = [made("migrate plan"), made("migrate finish")];
const read = (...args: string[]) => {
  const outcome = readCall(args, two);
  return outcome.ok
    ? [outcome.command?.name, { ...outcome.options }]
    : [outcome.problem.code, outcome.problem.message, outcome.problem.fix];
};

test("RFC 26 rules 4 and 5: a command of two words, and an option with a value", () => {
  assert.deepEqual(read("migrate", "plan", "--answers", "a.json"), ["migrate plan", { answers: "a.json" }]);
  assert.deepEqual(read("migrate", "plan", "--answers=-a"), ["migrate plan", { answers: "-a" }]);
  assert.deepEqual(read("migrate", "plan", "--answers", "-"), ["migrate plan", { answers: "-" }]);
  const nearest = 'write "fw-dev migrate plan".';
  assert.deepEqual(read("migrate", "paln"), ["cli.unknown_command", 'There is no command "migrate paln".', nearest]);
  // The second word may be a value.
  assert.deepEqual(read("migrat", "plan"), ["cli.unknown_command", 'There is no command "migrat".', nearest]);
  for (const args of [["--answers"], ["--answers="], ["--answers", "--json"]]) {
    assert.deepEqual(read("migrate", "plan", ...args), [
      ...["cli.invalid_value", 'The option "--answers" has no value.', 'write "--answers=" and the value.'],
    ]);
  }
});

test("RFC 26 rule 9: (S) a code that is a name of every object ends with 1 too", () => {
  for (const code of ["__proto__", "constructor", "toString"]) {
    assert.equal(
      exitCodeOf({ ok: false, result: null, problems: [{ code, where: [], message: "", fix: "" }] }),
      1,
      code,
    );
  }
});
