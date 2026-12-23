import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Secret } from "@unpublished/contracts";
import { type Environment, readSettings } from "../../src/settings/settings.ts";
import { fileWith, folder, manifestWith, noPipes, pipe, placesOf } from "../support/settings-app.ts";
import { testClock } from "../support/test-clock.ts";

const secret = { type: "string", secret: true };
const plugins = new Map([["@kite/a", manifestWith("a", { first: secret, second: secret })]]);

/** What the plugin gets for each reference, or the problems. */
async function follow(first: string, environment: Environment = {}, second?: string, milliseconds?: number) {
  const settings = { a: second === undefined ? { first } : { first, second } };
  const outcome = await readSettings({ settings }, plugins, environment, milliseconds);
  if (!outcome.ok) {
    return outcome.problems;
  }
  const names = second === undefined ? ["first"] : ["first", "second"];
  return names.map((name) => outcome.settings.get("@kite/a")?.get<Secret>(name).reveal());
}

test("RFC 10 rule 30: a secret is the text of a file without one line break at its end", async () => {
  for (const [content, text] of [
    ["a", "a"],
    ["a\n", "a"],
    ["a\r\n", "a"],
    ["a\n\n", "a\n"],
    ["a\r", "a\r"],
    ["\n a ", "\n a "],
    ["\ufeffa\n", "a"],
    ["\ufeff\ufeffa", "\ufeffa"],
    ["a".repeat(65_536), "a".repeat(65_536)],
  ] as const) {
    assert.deepEqual(await follow(`file:${fileWith(content)}`), [text]);
  }
});

test("RFC 10 rule 30: a secret from a variable is the text as it is", async () => {
  assert.deepEqual(await follow("env:A", { A: "\ufeffa \n" }), ["\ufeffa \n"]);
});

test("S-012.3 a secret that cannot be read says why, and names the reference", async () => {
  const file = (content: string | Uint8Array) => `file:${fileWith(content)}`;
  for (const [reference, reason, fix] of [
    ["env:NOT_THERE", "there is no such variable", "set env:NOT_THERE."],
    // Every object has something with this name.
    ["env:constructor", "there is no such variable", "set env:constructor."],
    ["env:EMPTY", "the variable is empty", "give a value to env:EMPTY."],
    [`file:${join(folder, "absent")}`, "there is no such file", "create "],
    [`file:${folder}`, "this is a folder", "name a file, and not "],
    [file(""), "the file is empty", "write the secret into "],
    [file("\ufeff\r\n"), "the file is empty", "write the secret into "],
    [file("a".repeat(65_537)), "the file has more than 64 KiB", "write only the secret into "],
    ["file:/dev/zero", "the file has more than 64 KiB", "write only the secret into "],
    [file(Uint8Array.of(0x6d, 0xff)), "the file is not UTF-8", "save as UTF-8 "],
    [`${file("marked")}/b`, "the file cannot be read (ENOTDIR)", "let whoever starts the app read "],
  ] as const) {
    assert.deepEqual(await follow(reference, { EMPTY: "" }), [
      {
        code: "settings.secret_missing",
        plugins: ["@kite/a"],
        message: `a does not get its secret "first": ${reason}.`,
        where: ['app.config.json: settings["a"]["first"]'],
        fix: fix.endsWith(".") ? fix : `${fix}${reference}.`,
      },
    ]);
  }
});

test("RFC 10 rule 43: a reference is shown in the safe form", async () => {
  const [problem] = await follow(`file:${join(folder, "a:b\n")}`);
  assert.equal(typeof problem === "object" && problem.fix, `create file:${join(folder, '"a:b\\n"')}.`);
});

test("RFC 10 rules 28 and 31: two pipes that nobody writes to take the time of one", { skip: noPipes }, async (t) => {
  const [first, second] = [pipe(), pipe()];
  const clock = testClock(t);
  const following = follow(`file:${first}`, {}, `file:${second}`, 2000);
  await clock.timerIsSet;
  await clock.endsAfter(following, 2000);
  const problems = await following;
  assert.deepEqual(
    problems.map((problem) => typeof problem === "object" && problem.message),
    [
      'a does not get its secret "first": the file was not read in time.',
      'a does not get its secret "second": the file was not read in time.',
    ],
  );
});

test("two settings that name the same pipe both get the whole text", { skip: noPipes }, async () => {
  const path = pipe();
  const following = follow(`file:${path}`, {}, `file:${path}`);
  setTimeout(() => appendFileSync(path, "abc\n"), 30);
  assert.deepEqual(await following, ["abc", "abc"]);
});

test("RFC 10 rule 37: a plugin cannot change a secret that another one shares with it", async () => {
  const both = new Map(["a", "b"].map((key) => [`@kite/${key}`, manifestWith(key, { first: secret })]));
  const settings = { a: { first: "env:SHARED" }, b: { first: "env:SHARED" } };
  const outcome = await readSettings({ settings }, both, { SHARED: "right" });
  assert(outcome.ok);
  const [a, b] = ["@kite/a", "@kite/b"].map((name) => outcome.settings.get(name)?.get<Secret>("first"));
  // An assignment fails anyway, because the prototype is frozen.
  assert.throws(() => Object.defineProperty(a ?? {}, "reveal", { value: () => "wrong" }), TypeError);
  assert.equal(b?.reveal(), "right");
});

test("RFC 10 rule 28: only the reference that wins is followed, and none beside a broken file", async () => {
  const config = { a: { first: "env:LOSES" } };
  assert.deepEqual(await placesOf({ plugins, config, environment: { APP__A__FIRST: "env:WINS", WINS: "x" } }), []);
  assert.deepEqual(await placesOf({ plugins, config, file: "[]" }), ["settings.file_not_loaded FILE"]);
});

test("RFC 10 rule 28: beside a broken file no reference is even opened", { skip: noPipes }, async () => {
  const start = performance.now();
  const problems = await follow(`file:${pipe()}`, { APP_SETTINGS_FILE: "broken" });
  assert.ok(performance.now() - start < 5000, "an opened pipe takes 10 seconds");
  assert.equal(problems.length, 1);
});

test("RFC 10 rule 40: secrets and missing settings come last, by key and name", async () => {
  const several = new Map([
    ["x", manifestWith("b", { m: { type: "string" }, a: secret, z: secret, n: { type: "integer" } }, ["m"])],
    ["y", manifestWith("a", { s: secret })],
  ]);
  const config = { b: { a: "env:A", z: "env:Z", n: "x" }, a: { s: "env:S" } };
  const place = (steps: string) => `app.config.json: settings${steps}`;
  assert.deepEqual(await placesOf({ plugins: several, config }), [
    `settings.invalid_value ${place('["b"]["n"]')}`,
    `settings.secret_missing ${place('["a"]["s"]')}`,
    `settings.secret_missing ${place('["b"]["a"]')}`,
    `settings.missing ${place('["b"]["m"]')}`,
    `settings.secret_missing ${place('["b"]["z"]')}`,
  ]);
});
