// What comes over the pipe. No app can write there by mistake, so small programs of these tests do it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { pathToFileURL } from "node:url";
import { type ChildCall, inChild } from "../src/child.ts";
import { internalError } from "../src/internal-error.ts";
import { folderWith, runFailing } from "./support/program.ts";

const isResult = (value: unknown): value is null => value === null;
const right = { answer: { ok: true, result: null, problems: [] } };

/** `writes` is code that has `say`, which writes one text to the pipe. */
function call(t: TestContext, writes: string): ChildCall<null> {
  const folder = mkdtempSync(join(tmpdir(), "child-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "child.mjs");
  const say =
    'import { writeSync } from "node:fs";\nconst say = (text) => { for (let b = Buffer.from(text); b.length;) b = b.subarray(writeSync(3, b)); };';
  writeFileSync(file, `${say}\n${writes}\n`);
  return { module: pathToFileURL(file), folder, environment: {}, patience: 10_000, isResult };
}
const saying = (...messages: unknown[]) =>
  `say(${JSON.stringify(messages.map((one) => `${JSON.stringify(one)}\n`).join(""))});`;

test("an answer of the right form is believed, also in pieces", async (t) => {
  assert.deepEqual(await inChild(call(t, saying(right))), right.answer);
  const [first, second] = ['{"answer":{"ok":true,"res', 'ult":null,"problems":[]}}\\n'];
  const pieces = `say('${first}'); await new Promise((then) => setTimeout(then, 50)); say('${second}');`;
  assert.deepEqual(await inChild(call(t, pieces)), right.answer);
});

const problem = { code: "a.b", where: [], message: "m", fix: "f" };
const wrong: Record<string, string> = {
  // A right answer follows both, so only their size is wrong.
  "12 megabytes in one line": `say(" ".repeat(12_000_000)); ${saying(right)}`,
  "12 megabytes in many lines": `for (let i = 0; i < 200_000; i += 1) ${saying({ loading: { plugin: "a".repeat(60) } })} ${saying(right)}`,
  "a very deep object": 'say("{\\"answer\\":" + "[".repeat(1_000_000) + "]".repeat(1_000_000) + "}\\n");',
  "__proto__ in the answer": 'say(`{"answer":{"ok":true,"result":null,"problems":[],"__proto__":{"ok":true}}}\\n`);',
  "__proto__ in place of a name": 'say(`{"answer":{"__proto__":{"ok":true},"result":null,"problems":[]}}\\n`);',
  "no JSON": 'say("hello\\n");',
  "an unknown message": saying({ hello: 1 }),
  "a result of another form": saying({ answer: { ...right.answer, result: 1 } }),
  "ok with a problem": saying({ answer: { ...right.answer, problems: [problem] } }),
  "not ok without one": saying({ answer: { ...right.answer, ok: false } }),
  "a problem with a name too many": saying({ problems: [{ ...problem, more: 1 }] }),
  "a place that is no text": saying({ problems: [{ ...problem, where: [1] }] }),
};
for (const [name, writes] of Object.entries(wrong)) {
  test(`RFC 26 rule 14: (S) ${name} over the pipe is an internal error`, async (t) => {
    const { ok, result, problems } = await inChild(call(t, writes));
    assert.deepEqual([ok, result, problems.at(-1)?.code], [false, null, "cli.internal_error"]);
    assert.equal(Object.hasOwn(Object.prototype, "ok"), false);
  });
}

test("RFC 26 rule 14: (S) very many problems in one message are taken, and do not stop the command", async (t) => {
  const small = JSON.stringify({ code: "", where: [], message: "", fix: "" });
  const many = `say('{"problems":[' + Array(180_000).fill('${small}').join() + ']}\\n');`;
  const { ok, problems } = await inChild(call(t, many));
  assert.deepEqual([ok, problems.length, problems.at(-1)?.code], [false, 180_001, "cli.internal_error"]);
});

test("RFC 26 rule 16: (S) the name of a plugin cannot reach the terminal as a command", async (t) => {
  const { problems } = await inChild(call(t, saying({ loading: { plugin: "a\u001b[2J" } })));
  assert.deepEqual(
    problems.map(({ code }) => code),
    ["cli.internal_error"],
  );
  assert.doesNotMatch(JSON.parse(JSON.stringify(problems[0]?.message)), /\p{Cc}/u);
});

test("RFC 26 rule 15: an error of the program itself has its kind and its places, and not its text", () => {
  const error = new TypeError("hunter2\n    at x (file:///hunter2/a.js:1:2)");
  const { code, where, message } = internalError(error);
  assert.equal(code, "cli.internal_error");
  assert.match(message, /: TypeError\. The text of the error is left out/u);
  assert.match(where[0] ?? "", /^file:\/\/.*child\.test\.ts:\d+:\d+$/u);
  assert.doesNotMatch(JSON.stringify([where, message]), /hunter2/u);
  assert.deepEqual(internalError("hunter2").where, []);
});

test("RFC 26 rule 15: a command that throws gives one object, and nothing of the error is printed", (t) => {
  const { status, stdout, stderr } = runFailing(folderWith(t, { "app.config.json": {} }), "fail", "--json");
  const { ok, result, problems } = JSON.parse(stdout);
  assert.deepEqual([status, ok, result, stderr], [1, false, null, ""]);
  assert.deepEqual([problems.length, problems[0].code], [1, "cli.internal_error"]);
  assert.match(problems[0].message, /: RangeError\./u);
  assert.match(problems[0].where[0], /failing\.ts:\d+:\d+$/u);
  assert.doesNotMatch(stdout, /hunter2/u);
});

test("an error in a child names our TypeScript, because source maps are on there", async (t) => {
  const answer = "{ ok: process.sourceMapsEnabled, result: null, problems: [] }";
  assert.equal((await inChild(call(t, `say(JSON.stringify({ answer: ${answer} }) + "\\n");`))).ok, true);
});
