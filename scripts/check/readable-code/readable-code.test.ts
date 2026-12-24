import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { linterArguments, readLinterReport } from "./linter-report.ts";
import { checkReadableCode, type Unfinished, unfinishedIn } from "./readable-code.ts";

const root = join(import.meta.dirname, "../../..");
const file = "packages/core/kernel/src/load.ts";
const check = (files: Record<string, string>, unfinished: Unfinished = {}) => checkReadableCode(files, [], unfinished);
const problemsIn = (code: string, path = file) => check({ [path]: code }).problems;

/** Each piece of code with the line that is refused and a part of the message. */
const refused: Record<string, [code: string, line: number, message: string]> = {
  "a private word at the front of a name": ["export const cutLine = 1;", 1, '"cutLine" has the private word "cut"'],
  "a private word in a function": ["\nexport function toldBy() {}", 2, '"toldBy" has the private word "told"'],
  "a private word in capitals": ["export const MOST_ASKING = 1;", 1, '"MOST_ASKING" has the private word "asking"'],
  "a private word of two words": ["const isTooMuch = 1;", 1, '"isTooMuch" has the private word "too much"'],
  "a private word as a property": ["interface Token { bearers: number }", 1, '"bearers"'],
  "a private word as a parameter": ["const run = (door: string) => run;", 1, '"door"'],
  "a private word as a new name for an import": ['import { line as sight } from "./a.ts";', 1, '"sight"'],
  "a rule in a comment": ["const a = 1; // RFC 33 rule 40", 1, 'a comment says "RFC 33"'],
  "rules in a comment of several lines": ["/**\n * Rules 31 and 43.\n */\nconst a = 1;", 1, '"Rules 31"'],
  "one of our RFCs with zeros": ["// As in RFC 0009.", 1, '"RFC 0009"'],
  "a story in a comment before a bracket": ["const a = {\n  // S-024.2\n};", 2, '"S-024.2"'],
  "a comment behind an address in a text": ['const a = "https://a.example"; // rule 7', 1, '"rule 7"'],
  "a story in a title": ['test("S-024.2 refuses it", () => {});', 1, 'the title of a test says "S-024.2"'],
  "a rule in a title with backticks": [`test(\`\${engine}: rule 7: it goes on\`, () => {});`, 1, '"rule 7"'],
  "a rule in the title of a part of a test": ['await context.test("RFC 9: a", () => {});', 1, '"RFC 9"'],
  "a spread of an object": ["const a = { ...{ b: 1, c: 2 } };", 1, "this spread does nothing"],
  "a spread over several lines": ["const a = {\n  b: 1,\n  ...{\n    c: 2,\n  },\n};", 3, "this spread does nothing"],
  "a spread in a call": ["run(...[1, 2]);", 1, "this spread does nothing"],
  "a spread of a list": ["const a = [...[1, 2], 3];", 1, "this spread does nothing"],
  "a spread with a type": ["const a = { ...({ b: 1 } as const) };", 1, "this spread does nothing"],
};
for (const [what, [code, line, message]] of Object.entries(refused)) {
  test(`refuses ${what}`, () => {
    const problems = problemsIn(code);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0]?.startsWith(`${file}:${line}: `), problems[0]);
    assert.ok(problems[0]?.includes(message), problems[0]);
  });
}

const accepted: Record<string, string> = {
  "words that only contain a private word":
    "const execute = 1; const shortcut = 2; const insight = 3; const outdoor = 4;",
  "a private word that somebody else chose":
    'import { cut } from "a"; cut(); socket.told(); const { behind } = socket;',
  "a private word in a comment or a text": 'const a = "the door"; // It is cut here.',
  "the RFCs of the internet": "// As RFC 9110 and RFC 6265 say it.\nconst a = 1;",
  "a reference that is a value": 'const place = "RFC 33 rule 40"; const form = /S-024/u;',
  "a word that only begins like a reference":
    "// The rule holds for 3 lines, and rulers 4 do not. HTTPS-024.\nconst a = 1;",
  "spreads that do something": "const a = { ...(b && { c: 1 }), ...rest, ...[1].map(run) }; run(...list);",
};
for (const [what, code] of Object.entries(accepted)) {
  test(`accepts ${what}`, () => assert.deepEqual(problemsIn(code), []));
}

test("refuses a name that two files export, at both places, and says where the other one is", () => {
  const other = "packages/core/data/src/find.ts";
  const files = { [file]: "export interface Place {}", [other]: "\nconst Place = 1;\nexport { Place };" };
  assert.deepEqual(check(files).problems, [
    `${other}:3: "Place" is exported by ${file}:1 too. Give it a name that says which one it is.`,
    `${file}:1: "Place" is exported by ${other}:3 too. Give it a name that says which one it is.`,
  ]);
  const three = { ...files, "packages/core/http/src/a.ts": "export const { Place } = b;" };
  assert.equal(check(three).problems.length, 3);
});

test("accepts a name that is passed on, a type beside its value, and the same helper in two tests", () => {
  const files = {
    [file]: "export interface Place {}\nexport const Place = 1;",
    "packages/core/kernel/src/index.ts": 'export { Place } from "./load.ts";',
    "packages/core/kernel/src/other.ts": 'import { Place } from "./load.ts";\nexport { Place };',
    "packages/core/kernel/test/support/a.ts": "export const start = 1;",
    "tests/support/b.ts": "export const start = 1;",
  };
  assert.deepEqual(check(files).problems, []);
});

const switches = [
  "lint/complexity/noExcessiveCognitiveComplexity",
  "lint/complexity/noExcessiveLinesPerFunction",
  "lint/style/noExcessiveLinesPerFile",
  "lint/complexity",
  "lint",
];
test("refuses a comment that switches off a limit, in each form that the linter obeys, also in a listed package", () => {
  const forms = [
    (rule: string) => `// biome-ignore ${rule}: a`,
    (rule: string) => `/* biome-ignore-all ${rule}: a */`,
    (rule: string) => `/** biome-ignore-start ${rule}: a */`,
    (rule: string) => `/** * biome-ignore ${rule}(a): a */`,
  ];
  const message = "this comment switches off a limit for the code. Remove it, and split the function instead.";
  for (const rule of switches) {
    for (const form of forms) {
      const { problems } = check(
        { [file]: `${form(rule)}\nconst cut = 1;` },
        { "packages/core/kernel": { rules: ["words"] } },
      );
      assert.deepEqual(problems, [`${file}:1: ${message}`], form(rule));
    }
    const long = `/**\n * Why.\n * biome-ignore ${rule}: a\n */\nconst a = 1;`;
    assert.deepEqual(problemsIn(long), [`${file}:1: ${message}`], long);
  }
  assert.deepEqual(problemsIn("// biome-ignore lint/suspicious/noExplicitAny: a forged file\nconst a = 1;"), []);
});

test("a package on the list may still break the rules named there, and no other one", () => {
  const files = { [file]: "const cut = { ...{ a: 1 } };", "packages/core/data/src/a.ts": "const cut = 1;" };
  const { problems, note } = check(files, { "packages/core/kernel": { rules: ["words"] } });
  assert.deepEqual(problems, [
    'packages/core/data/src/a.ts:1: the name "cut" has the private word "cut". Say what it is with a word of the trade.',
    `${file}:1: this spread does nothing. Write what is inside it without the spread.`,
  ]);
  assert.equal(note, "1 places still to clean");
});

const place = "scripts/check/readable-code/unfinished.ts";
test("the list only gets shorter: what is clean and what is not there has to go", () => {
  const files = { [file]: "const cut = 1;", "scripts/a.ts": "const a = 1;" };
  const list: Unfinished = {
    "packages/core/kernel": { rules: ["words", "spreads"] },
    "packages/core/gone": { rules: [], complicated: 2 },
    scripts: { rules: ["words"] },
  };
  assert.deepEqual(check(files, list).problems, [
    `${place}: packages/core/kernel follows the rule "spreads" now. Take it out of the list.`,
    `${place}: scripts follows the rule "words" now. Take it out of the list.`,
    `${place}: there is no code in packages/core/gone. Take it out of the list.`,
  ]);
});

test("a listed package has as many complicated functions as the list says: one more is refused, and the number falls", () => {
  const files = { [file]: "", "packages/core/data/src/a.ts": "" };
  const complicated = (line: number, path = file) => ({
    file: path,
    line,
    message: "Too much.",
    isTooComplicated: true,
  });
  const problemsWith = (count: number, list: Unfinished) =>
    checkReadableCode(
      files,
      Array.from({ length: count }, (_, index) => complicated(index + 1)),
      list,
    ).problems;
  const two = { "packages/core/kernel": { rules: [], complicated: 2 } };
  assert.deepEqual(problemsWith(2, two), []);
  assert.deepEqual(problemsWith(3, two), [
    `packages/core/kernel has 3 complicated functions, and ${place} allows 2. Split the new one by meaning: ` +
      `${file}:1, ${file}:2, ${file}:3`,
  ]);
  assert.deepEqual(problemsWith(1, two), [
    `${place}: packages/core/kernel has 1 complicated functions now. Write 1 in place of 2.`,
  ]);
  assert.deepEqual(problemsWith(0, two), [
    `${place}: packages/core/kernel has no complicated function now. Take "complicated" out of the list.`,
  ]);
  assert.deepEqual(problemsWith(1, {}), [`${file}:1: Too much. Split this function by meaning.`]);
  // The number of one package lets nothing through in another one.
  const other = checkReadableCode(
    files,
    [complicated(1), complicated(2), complicated(1, "packages/core/data/src/a.ts")],
    two,
  );
  assert.deepEqual(other.problems, ["packages/core/data/src/a.ts:1: Too much. Split this function by meaning."]);
});

test("the list that fits some code lets exactly this code through", () => {
  const files = { [file]: "const cut = 1; // rule 7", "scripts/a.ts": "const a = 1;" };
  const linter = [{ file, line: 1, message: "Too much.", isTooComplicated: true }];
  const list = unfinishedIn(files, linter);
  assert.deepEqual(list, { "packages/core/kernel": { rules: ["words", "references"], complicated: 1 } });
  assert.deepEqual(checkReadableCode(files, linter, list).problems, []);
});

/** A function whose complexity is `ifs`. */
const withIfs = (name: string, ifs: number) =>
  `export function ${name}(a: number) {\n${`  if (a) return ${1};\n`.repeat(ifs)}  return a;\n}\n`;
const lines = (count: number) => "  a();\n".repeat(count);

test("with the real linter: too complicated is refused, one at the limit is not, and too long is only a hint", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "readable-"));
  t.after(() => rmSync(folder, { recursive: true }));
  cpSync(join(root, "biome.json"), join(folder, "biome.json"));
  const files = {
    "scripts/simple.ts": withIfs("simple", 15),
    "scripts/hard.ts": withIfs("hard", 16),
    "scripts/fits.ts": `export function fits() {\n${lines(60)}}\n`,
    "scripts/long.ts": `export function long() {\n${lines(61)}}\n`,
    "scripts/full.ts": "a();\n".repeat(300),
    "scripts/over.ts": "a();\n".repeat(301),
  };
  mkdirSync(join(folder, "scripts"));
  for (const [path, code] of Object.entries(files)) {
    writeFileSync(join(folder, path), code);
  }
  execFileSync("git", ["init", "--quiet", folder]);
  const report = execFileSync(join(root, "node_modules/.bin/biome"), linterArguments, {
    cwd: folder,
    encoding: "utf8",
    stdio: "pipe",
  });
  const { problems, hints = [] } = checkReadableCode(files, readLinterReport(report, folder), {});
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0] ?? "", /^scripts\/hard\.ts:1: .*16.*max: 15.*Split this function by meaning\.$/u);
  assert.deepEqual(hints.map((hint) => hint.split(": ")[0]).sort(), ["scripts/long.ts:1", "scripts/over.ts:1"]);
});
