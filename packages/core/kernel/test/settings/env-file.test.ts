// How the lines of `.env` are read (RFC 26 rule 47). What they do in an app: test/load/env-file.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readEnvFile, readLines } from "../../src/settings/env-file.ts";
import { noPipes, pipe } from "../support/settings-app.ts";

/** What each name has, and the place of each problem. `null` is a value that nobody can be sure of. */
function readOf(text: string) {
  const { variables, faults, problems } = readLines(text, ".env");
  const unsure = Object.fromEntries([...faults.keys()].map((name) => [name, null]));
  return [{ ...variables, ...unsure }, problems.map(({ code, where }) => `${code} ${where.join()}`)];
}
const line = (number: number) => `settings.file_not_loaded .env:${number}`;

for (const [name, text, expected] of [
  ["a value", "A=1", { A: "1" }],
  ["nothing behind the equals sign", "A=\nB=1", { A: "", B: "1" }],
  ["a space there, and the next line is not the value", "A= \nB=1", { A: "", B: "1" }],
  ["`export` and spaces", "export A=1\n \texport  B = 2 \n", { A: "1", B: "2" }],
  ["lines that end as on Windows", "A=1\r\nB=2\r\n", { A: "1", B: "2" }],
  ["comments, and lines that are not ours", '# APP__A=1\n\nhello\n=3\nB="1" # one', { B: "1" }],
  ["quotation marks around a # and others", "A=\"a#b=c\"\nB=' x '\nC=`\"'`", { A: "a#b=c", B: " x ", C: "\"'" }],
  ["a line end in double quotation marks", "A=\"a\\nb\"\nB='a\\nb'", { A: "a\nb", B: "a\\nb" }],
  ["a rare sign that some take for a line end", "A=1\u20282", { A: "1\u20282" }],
  ["a value of several lines", 'A="1\nAPP__B=2\nAPP__C"\nB=3', { A: "1\nAPP__B=2\nAPP__C", B: "3" }],
] as const) {
  test(`RFC 26 rule 47: .env may have ${name}`, () => assert.deepEqual(readOf(text), [expected, []]));
}

test("RFC 26 rule 47: a name in .env that every object has is a name like others", () => {
  const { variables } = readLines("__proto__=x\nconstructor=y", ".env");
  assert.deepEqual(Object.entries(variables), [
    ["__proto__", "x"],
    ["constructor", "y"],
  ]);
});

test("RFC 26 rule 47: a line with very many spaces does not hold up the start", () => {
  const spaces = " ".repeat(200_000);
  const before = performance.now();
  assert.deepEqual(readOf(`A${spaces}=${spaces}x${spaces}y${spaces}`), [{ A: `x${spaces}y` }, []]);
  assert.ok(performance.now() - before < 2000); // A slow way takes minutes.
});

for (const [name, text] of [
  ["a # and no quotation marks", "A=abc#def"],
  ["a comment behind it and no quotation marks", "A=abc # def"],
  ["a quotation mark that nothing closes", 'A="abc'],
  ["something behind the closing one", 'A="abc"def'],
  ["a name that stands more than once", "A=1\nA=2\nA=3"],
] as const) {
  test(`RFC 26 rule 47: nobody can be sure of a value in .env with ${name}`, () => {
    assert.deepEqual(readOf(`${text}\nB=2`), [{ A: null, B: "2" }, []]);
  });
}

for (const [name, text, expected] of [
  ["no equals sign", "B=1\nAPP__CORE__ENVIRONMENT development", [{ B: "1" }, [line(2)]]],
  ["`export` and no equals sign", "  export APP__CORE__PORT", [{}, [line(1)]]],
  ["a colon", "APP__CORE__PORT: 3000", [{}, [line(1)]]],
  ["a colon, and an equals sign in the value", "APP__CORE__DATABASE_PASSWORD: geheim=1", [{}, [line(1)]]],
  ["small letters in its name", "APP__core__port=1", [{}, [line(1)]]],
  ["quotation marks around its name", '"APP__CORE__PORT"=1', [{}, [line(1)]]],
  ["a value of several lines in front of it", 'A="1\n2"\nAPP__B', [{ A: "1\n2" }, [line(3)]]],
  ["the line ends of old computers", "APP__A=1\rAPP__B=2", [{}, [line(1)]]],
  ["a value that takes the next line with it", 'A="abc\nB="def"', [{ A: null }, [line(1)]]],
] as const) {
  test(`RFC 26 rule 47: a line of .env is refused with ${name}`, () => assert.deepEqual(readOf(text), expected));
}

test("RFC 26 rule 47: a pipe that nobody writes to is given up", { skip: noPipes }, async () => {
  const path = pipe();
  const { problems } = await readEnvFile(path, 50);
  assert.deepEqual(
    problems.map(({ code, where }) => [code, ...where]),
    [["settings.file_not_loaded", path]],
  );
});
