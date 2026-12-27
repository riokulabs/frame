// The tests of an author in processes of their own (RFC 33 rules 27, 34 and 35). It needs no database.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, suite, test } from "node:test";
import { type Place, runAuthorTests } from "../../src/conformance/run-files.ts";

const temporary = mkdtempSync(join(tmpdir(), "author-tests-"));
after(() => rmSync(temporary, { recursive: true, force: true }));
const setups = join(temporary, "setups.json");
const login = { host: "127.0.0.1", port: 1, user: "tests", password: "its password", database: "tests" };
writeFileSync(
  setups,
  JSON.stringify([
    { engine: "postgres", ...login },
    { engine: "mariadb", ...login },
  ]),
);
const placeOf = (name: string, version: string, number: string): Place => ({
  ...{ name, version, environment: { ...process.env, APP_TEST_SETUPS_FILE: setups, APP_TEST_SETUP: number } },
  async clean() {},
});
const postgres = placeOf("postgres", "16.15", "1");
const usual = { fileMs: 30_000, callMs: 10_000, runs: 10 };

const start = `import { test } from "node:test";
import { channel } from "node:diagnostics_channel";
const call = (is, number = 1) => channel("app-test:call").publish({ call: number, is });
const asked = () => { call("begun"); call("over"); };
`;
async function ran(files: Readonly<Record<string, string>>, places: readonly Place[], limits = usual) {
  const folder = mkdtempSync(join(temporary, "tests-"));
  for (const [name, code] of Object.entries(files)) {
    writeFileSync(join(folder, name), start + code);
  }
  return runAuthorTests(folder, places, limits);
}
/** What it found, with the test, the text and the answers of each. */
async function run(files: Readonly<Record<string, string>>, places: readonly Place[] = [postgres], limits = usual) {
  const { found, untested, requests } = await ran(files, places, limits);
  return {
    found: found.map(({ code, file, test: name, says, answers }) => ({
      ...{ code, file, says },
      ...(name !== undefined && { test: name }),
      ...(answers !== undefined && { answers: answers.map(({ answer, ...setup }) => [setup.name, answer]) }),
    })),
    untested: untested.map(({ name, why }) => `${name}: ${why}`),
    requests,
  };
}

suite("what fails", { concurrency: 2 }, () => {
  test("(S) S-053.1: a process that ends before its tests are over has failed, and the other tests run", async () => {
    const ended = (says: string, more: object = {}) => ({
      ...{ code: "conformance.no_answer", says: `The process ended before ${says} over on postgres 16.15.`, ...more },
    });
    const files = {
      "a.test.js": `test("one", asked); test("two", () => { process.exit(0); }); test("three", asked);`,
      "b.test.js": `test("never", asked); process.exit(0);`,
    };
    assert.deepEqual(await run(files), {
      found: [
        ended("the test was", { file: "a.test.js", test: "two" }),
        ended("the tests of the file were", { file: "b.test.js" }),
      ],
      untested: [],
      requests: 2,
    });
  });
});

test("(S) RFC 33 rule 5: after each process that did not end by itself, what has its mark is removed", async () => {
  const folder = mkdtempSync(join(temporary, "tests-"));
  const file = (name: string, code: string) => writeFileSync(join(folder, name), start + code);
  const marks = join(folder, "marks.txt");
  const write = `import { appendFileSync } from "node:fs";
    appendFileSync(${JSON.stringify(marks)}, process.env.APP_TEST_RUN + "\\n");`;
  file(
    "a.test.js",
    `${write} test("waits", async () => { call("begun"); await new Promise(() => setInterval(() => {}, 1000)); });`,
  );
  file("b.test.js", `${write} test("fails", () => { asked(); throw new Error("no"); });`);
  const cleaned: string[] = [];
  const place: Place = {
    ...postgres,
    async clean(mark) {
      cleaned.push(mark);
      throw new Error("The server does not answer.");
    },
  };
  const { found, left } = await runAuthorTests(folder, [place], { ...usual, callMs: 300 });
  const given = readFileSync(marks, "utf8").trim().split("\n");
  assert.equal(new Set(given).size, 3); // The first file twice, and the second one once.
  assert.deepEqual(cleaned, [given[0]]);
  assert.match(cleaned[0] ?? "", /^[0-9a-f]{8}$/);
  assert.deepEqual([...left], [[place, [`check_${given[0]}`]]]);
  assert.deepEqual(found.map(({ code }) => code).sort(), ["conformance.no_answer", "conformance.test_failed"]);
});

suite("no test is left out in silence", { concurrency: 2 }, () => {
  test('S-053.3: with a test marked as "only", the others did not run, and the file is untested', async () => {
    const files = {
      "a.test.js": `test.only("one", asked); test("two", () => { throw new Error("two"); });`,
      "b.test.js": `import { describe } from "node:test";
        describe("shop", () => { test("one", asked); test("two", { only: true }, asked); });`,
      "c.test.js": `import { only } from "node:test"; only("one", asked);`,
      "d.test.js": `test("it is only a name", asked);`,
    };
    const why = 'its tests: one is marked as "only", so others do not run on postgres 16.15';
    assert.deepEqual(await run(files), {
      ...{ found: [], requests: 4 },
      untested: ["a", "b", "c"].map((name) => `${name}.test.js: ${why}`),
    });
  });
});

suite("what is told besides", { concurrency: 2 }, () => {
  test("S-053.3: what did not run is untested: no file, no call, a skipped test and one marked as todo", async () => {
    assert.deepEqual(await run({}), {
      ...{ found: [], requests: 0 },
      untested: ["the author's tests: there is no file that ends in .test.ts or .test.js"],
    });
    assert.deepEqual((await run({ "a.test.js": `test("one", () => {});` })).untested, [
      "the author's tests: none of them asks the app for anything",
    ]);
    const code = `test("one", asked); test.skip("two", asked); test.todo("three");`;
    assert.deepEqual(await run({ "a.test.js": code }), {
      ...{ found: [], requests: 1 },
      untested: [
        "a.test.js: two: it is skipped on postgres 16.15",
        'a.test.js: three: it is marked as "todo" on postgres 16.15',
      ],
    });
  });

  test("S-053.1: a file with a mistake has failed, and one that leaves a timer has not", async () => {
    const files = {
      "a.test.js": "const = 1;",
      "b.test.ts": `test("one", (): void => { asked(); setInterval(() => {}, 1000); });`,
    };
    const { found, requests } = await run(files, [postgres], { ...usual, fileMs: 15_000 });
    assert.equal(requests, 1);
    assert.deepEqual(found, [
      {
        ...{ code: "conformance.test_failed", file: "a.test.js", says: "The file cannot be run on postgres 16.15." },
        answers: [["postgres", "SyntaxError: Unexpected token '='"]],
      },
    ]);
  });

  test("(S) S-053.1: a try to reach something outside is told, also when the test catches it", async () => {
    const code = `test("one", async () => { asked(); await fetch("http://192.0.2.1/").catch(() => {}); });`;
    assert.deepEqual((await run({ "a.test.js": code })).found, [
      {
        ...{ code: "test.outside_call", file: "a.test.js" },
        says: "The code tried to open a connection on postgres 16.15.",
      },
    ]);
  });
});
