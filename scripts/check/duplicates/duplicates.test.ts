import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { checkDuplicates, judge } from "./duplicates.ts";

const root = join(import.meta.dirname, "../../..");

/** `count` lines of nine tokens each. No line is like another one, or like one with another `name`. */
const lines = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${name}${index}(a${index}, b${index}, c${index});\n`).join("");

const smallest = `${lines("copy", 7)}end(a, b);\n`; // 8 lines, and 7 times 9 plus 7 is 70 tokens.

/** Runs the check with the settings of this repository on a small project. */
function check(context: TestContext, files: Record<string, string>, accepted: object[] = []) {
  const folder = mkdtempSync(join(tmpdir(), "copies-"));
  context.after(() => rmSync(folder, { recursive: true }));
  execFileSync("git", ["-C", folder, "init", "--quiet"]);
  copyFileSync(join(root, ".jscpd.json"), join(folder, ".jscpd.json"));
  const all = { ...files, "scripts/check/duplicates/accepted-copies.json": JSON.stringify(accepted) };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  return checkDuplicates(folder).problems;
}

// So much other code that a few copies stay under 2 percent of it.
const other = { "packages/core/data/src/other.ts": lines("other", 2000) };
const twice = (text: string) => ({
  ...other,
  "packages/core/data/src/a.ts": text,
  "packages/core/http/src/b.ts": text,
});

test("refuses a copy of exactly 8 lines and 70 tokens in two packages, and names both places", (context) => {
  const problems = check(context, twice(smallest));
  assert.equal(problems.length, 1);
  assert.match(
    problems[0] ?? "",
    /^packages\/core\/data\/src\/a\.ts:1-8 and packages\/core\/http\/src\/b\.ts:1-8: .* 8 lines and 70 tokens \(duplicate code rule\)/,
  );
});

test("refuses a copy in one file", (context) => {
  const text = `${lines("copy", 9)}between();\n${lines("copy", 9)}`;
  const problems = check(context, { ...other, "packages/core/data/src/a.ts": text });
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^packages\/core\/data\/src\/a\.ts:1-9 and packages\/core\/data\/src\/a\.ts:11-19: /);
});

test("refuses a copy in a folder that is only named like one for tests", (context) => {
  for (const folder of [
    "packages/core/http/src/tests",
    "packages/core/http/src/test",
    "packages/core/http/src/packages/a/test",
  ]) {
    const problems = check(context, {
      ...twice(smallest),
      "packages/core/http/src/b.ts": "",
      [`${folder}/b.ts`]: smallest,
    });
    assert.equal(problems.length, 1, folder);
    assert.ok(problems[0]?.includes(`${folder}/b.ts:1-8`), folder);
  }
});

test("accepts a copy that is too small, in a test or in a generated file", (context) => {
  const long = "copy(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p, q, r, s, t, u, v, w, x, y, z);\n";
  const cases = {
    "8 lines, 69 tokens": twice(`${lines("copy", 7)}end(a, b)\n`),
    "7 lines, more than 70 tokens": twice(`${lines("copy", 6)}${long}`),
    "a test": { ...twice(smallest), "packages/core/http/src/b.ts": "", "packages/core/http/test/b.test.ts": smallest },
    "a helper of tests": {
      ...twice(smallest),
      "packages/core/http/src/b.ts": "",
      "packages/core/http/test/b.ts": smallest,
    },
    "a generated file": {
      ...twice(smallest),
      "packages/core/http/src/b.ts": "",
      "packages/core/http/src/b.generated.ts": smallest,
    },
  };
  for (const [name, files] of Object.entries(cases)) {
    assert.deepEqual(check(context, files), [], name);
  }
});

test("a comment cannot hide a copy", (context) => {
  // In two parts, because this file may not have such a comment either.
  const comment = (word: string) => `// ${["jscpd", word].join(":")}\n`;
  const problems = check(context, twice(comment("ignore-start") + smallest + comment("ignore-end")));
  assert.deepEqual(
    problems.map((problem) => problem.split(" (")[0]),
    [
      "packages/core/data/src/a.ts:1: remove this comment",
      "packages/core/data/src/a.ts:10: remove this comment",
      "packages/core/http/src/b.ts:1: remove this comment",
      "packages/core/http/src/b.ts:10: remove this comment",
    ],
  );
});

test("a file named .ignore cannot hide a copy", (context) => {
  const problems = check(context, { ...twice(smallest), "packages/core/http/.ignore": "src/b.ts\n" });
  assert.match(problems.join("\n"), /^packages\/core\/http\/\.ignore: remove this file \(duplicate code rule\)/);
});

/** Takes the entry out of the message, as a person would, and adds a reason. */
function accept(problem = "", reason = "Both are removed in the next version.") {
  return { ...JSON.parse(problem.slice(problem.indexOf("{"))), reason };
}

test("accepts a copy with a reason, and still refuses a second one", (context) => {
  const files = twice(smallest);
  const accepted = accept(check(context, files)[0]);
  assert.deepEqual(check(context, files, [accepted]), []);

  const again = check(context, { ...files, "packages/core/data/src/c.ts": smallest }, [accepted]);
  assert.equal(again.length, 1);
  assert.match(again[0] ?? "", /packages\/core\/data\/src\/c\.ts:1-8/);

  const another = lines("another", 9);
  const second = check(
    context,
    {
      ...other,
      "packages/core/data/src/a.ts": `${smallest}one();\n${another}`,
      "packages/core/http/src/b.ts": `${smallest}two();\n${another}`,
    },
    [accepted],
  );
  assert.equal(second.length, 1);
  assert.match(second[0] ?? "", /a\.ts:9-18 and packages\/core\/http\/src\/b\.ts:9-18/);
});

test("one entry accepts one copy, also between the same two files", () => {
  const place = (name: string, start: number) => ({ name, start, end: start + 7 });
  const copy = (start: number) => ({
    ...{ firstFile: place("a.ts", 1), secondFile: place("b.ts", start) },
    ...{ fragment: smallest, lines: 8, tokens: 70 },
  });
  const report = { duplicates: [copy(1), copy(21)], statistics: { total: { percentage: 0, sources: 2 } } };
  const accepted = accept(judge(report, [])[0]);
  const problems = judge(report, [accepted]);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^a\.ts:1-8 and b\.ts:21-28: /);
});

test("refuses an accepted copy that is no longer there", (context) => {
  const accepted = accept(check(context, twice(smallest))[0]);
  const problems = check(context, other, [accepted]);
  assert.equal(problems.length, 1);
  assert.match(
    problems[0] ?? "",
    /^scripts\/check\/duplicates\/accepted-copies\.json: .* matches no copy .*Remove the entry/,
  );
});

test("fails when jscpd reads no code", (context) => {
  assert.deepEqual(check(context, { ...other, ".jscpd.json": '{ "format": ["python"] }' }), [
    "jscpd read no code. Look at .jscpd.json.",
  ]);
});

test("refuses an accepted copy without a reason", (context) => {
  const files = twice(smallest);
  const problems = check(context, files, [accept(check(context, files)[0], " ")]);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^scripts\/check\/duplicates\/accepted-copies\.json: .* needs a "reason"/);
});

test("refuses more than 2 percent of copies, also when each is accepted, and does not count tests", (context) => {
  const files = {
    ...twice(smallest),
    "packages/core/data/src/other.ts": lines("other", 100),
    "packages/core/data/test/rows.test.ts": lines("rows", 2000),
  };
  const [copy, total, ...rest] = check(context, files);
  assert.deepEqual(rest, []);
  assert.match(total ?? "", /The limit is 2 percent \(total duplication rule\)/);
  assert.deepEqual(check(context, files, [accept(copy)]), [total]);
});

test("exactly 2 percent is accepted", () => {
  const report = (percentage: number) => ({ duplicates: [], statistics: { total: { percentage, sources: 1 } } });
  assert.deepEqual(judge(report(2), []), []);
  assert.equal(judge(report(2.01), []).length, 1);
});
