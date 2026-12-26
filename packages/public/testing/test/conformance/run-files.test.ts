// The tests of an author in processes of their own (RFC 33 rules 27, 34 and 35). It needs no database.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, suite, test } from "node:test";
import { type Place, runAuthorTests } from "../../src/conformance/run-files.ts";
import { makeTestReport, showTestReport } from "../../src/run-report/run-report.ts";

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
const mariadb = placeOf("mariadb", "11.8.10", "2");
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

// Alone: its limit is short, and others would slow it down.
test("S-053.1: a test that hangs is named, and the ones before and after it run", async () => {
  const code = `test("one", asked);
  test("two", () => new Promise(() => setInterval(() => {}, 1000)));
  test("three", () => { asked(); asked(); throw new Error("three ran"); });`;
  assert.deepEqual(await run({ "a.test.js": code }, [postgres], { ...usual, fileMs: 4000 }), {
    found: [
      {
        ...{ code: "conformance.test_failed", file: "a.test.js", test: "three" },
        ...{ says: "The test fails on postgres 16.15.", answers: [["postgres", "three ran"]] },
      },
      {
        ...{ code: "conformance.no_answer", file: "a.test.js", test: "two" },
        says: "After 4 seconds, the test was not over on postgres 16.15.",
      },
    ],
    untested: [],
    requests: 3,
  });
});

suite("what fails", { concurrency: 2 }, () => {
  test("S-053.1: a call without an answer is told with its test, long before the file is too late", async () => {
    const code = `test("outer", async (t) => { await t.test("asks (1)", async () => {
      call("begun"); await new Promise(() => setInterval(() => {}, 1000)); }); });
    test("next", asked);`;
    assert.deepEqual(await run({ "a.test.js": code }, [postgres], { ...usual, callMs: 500 }), {
      found: [
        {
          ...{ code: "conformance.no_answer", file: "a.test.js", test: "outer > asks (1)" },
          says: "A call had no answer after 0.5 seconds on postgres 16.15.",
        },
      ],
      untested: [],
      requests: 1,
    });
  });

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

  test("S-053.1: a failure is told once with every setup that has it, and with what each one said", async () => {
    const files = {
      "a.test.js": `const on = process.env.APP_TEST_SETUP;
      test("same name", () => { asked(); throw new Error("no " + on); });
      test("only one", () => { if (on === "2") throw new Error("here"); });`,
      "b.test.js": `test("same name", () => { throw new Error("other"); });`,
    };
    const failed = { code: "conformance.test_failed" };
    assert.deepEqual((await run(files, [postgres, mariadb])).found, [
      {
        ...{ ...failed, file: "a.test.js", test: "same name" },
        says: "The test fails on mariadb 11.8.10 and postgres 16.15.",
        answers: [
          ["postgres", "no 1"],
          ["mariadb", "no 2"],
        ],
      },
      {
        ...{ ...failed, file: "b.test.js", test: "same name" },
        says: "The test fails on mariadb 11.8.10 and postgres 16.15.",
        answers: [
          ["postgres", "other"],
          ["mariadb", "other"],
        ],
      },
      {
        ...{ ...failed, file: "a.test.js", test: "only one" },
        ...{ says: "The test fails on mariadb 11.8.10.", answers: [["mariadb", "here"]] },
      },
    ]);
  });
});

/** For a file whose tests tell what they sent and what came, as a client of the kit does. */
const answering = `const heard = channel("app-test:answer");
  const on = process.env.APP_TEST_SETUP;
  const look = async () => [];
  let last = 0;
  const begins = (name, sent = {}, workspace = "w") => {
    last += 1;
    heard.publish({ call: last, is: "begun", asked: { kind: "action", name, owner: "desk", sent }, workspace, look });
    return last;
  };
  const ends = (call, came) => heard.publish({ call, is: "over", came });`;

test("S-053.1: what differs runs twice more, and what differs by chance or by who was first is no difference", async () => {
  const code = `${answering}
  test("a set", () => {
    asked();
    const sent = { page: 1 };
    const call = begins("desk.list", sent);
    sent.page = 2;
    ends(call, { on });
  });
  test("dice", () => ends(begins("desk.dice"), { now: Math.random() }));
  test("at once", () => {
    const [one, other] = [begins("desk.first", {}, "shared"), begins("desk.first", {}, "shared")];
    ends(other, { on });
    ends(one, { on });
  });
  test("after that", () => ends(begins("desk.last", {}, "shared"), { on }));
  test("ends of lines", () => ends(begins("desk.text"), { text: "a\\u2028b\\u2029" + on }));
  ends(begins("desk.outside"), { on });`;
  assert.deepEqual(await run({ "a.test.js": code }, [postgres, mariadb]), {
    found: [
      {
        ...{ code: "conformance.different", file: "a.test.js", test: "a set" },
        says: "desk.list gives different answers.",
        answers: [
          ["postgres", { on: "1" }],
          ["mariadb", { on: "2" }],
        ],
      },
      {
        ...{ code: "conformance.different", file: "a.test.js", test: "ends of lines" },
        says: "desk.text gives different answers.",
        answers: [
          ["postgres", { text: "a\u2028b\u20291" }],
          ["mariadb", { text: "a\u2028b\u20292" }],
        ],
      },
    ],
    untested: ["a.test.js: dice: answers differently each time"],
    requests: 1,
  });
});

test("S-053.1: the report says how many tests were not compared, or only in part, and why", async () => {
  const code = `${answering}
  test("compared", () => { asked(); ends(begins("desk.list"), {}); });
  test("at once", () => {
    for (const call of [begins("desk.list", {}, "shared"), begins("desk.list", {}, "shared")]) ends(call, {});
  });
  test("after that", () => ends(begins("desk.list", {}, "shared"), {}));
  test("at once on one of them", () => {
    const calls = [begins("desk.list", {}, "own")];
    if (on === "1") calls.push(begins("desk.list", {}, "own"));
    for (const call of calls) ends(call, {});
  });
  test("in part", () => { ends(begins("desk.list"), {}); if (on === "2") throw new Error("here"); });`;
  const { left: _, requests, ...facts } = await ran({ "a.test.js": code }, [postgres, mariadb]);
  const report = makeTestReport({
    ...{ ...facts, test: "conformance", tried: { collections: 0, relations: 0, actions: 0, requests }, secrets: [] },
    setups: [postgres, mariadb].map(({ name, version }) => ({ name, version, tried: true, counts: true })),
  });
  assert.equal(
    showTestReport(report),
    `conformance: failed
  postgres 16.15    tried
  mariadb 11.8.10   tried
  1 test compared only in part: it failed, so what it stored does not count
  3 tests not compared: two calls ran at the same moment, in it or earlier in its workspace

error conformance.test_failed: the author's tests
  The test fails on mariadb 11.8.10.
  Test: a.test.js, "in part"
  mariadb 11.8.10: "here"
  Where: a.test.js
  Fix: correct the plugin or the test.
`,
  );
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

test("S-053.1: a test that ends the process under another name each time does not repeat its file without end", async () => {
  const code = `test("at " + process.hrtime.bigint(), () => { process.exit(0); });`;
  const { found } = await run({ "a.test.js": code }, [postgres], { ...usual, runs: 3 });
  assert.equal(found.length, 3);
  assert.ok(found.every((one) => one.code === "conformance.no_answer"));
});

test("(S) RFC 33 rule 19: what the code under test writes in the place of our lines does not end the run", async () => {
  const lines = ["null", "5", '{"ends":5}', '{"begins":5}', '{"test":5,"state":"failed"}', '{"is":"over"}'];
  const code = `import { writeSync } from "node:fs";
    test("writes", () => { asked(); writeSync(3, ${JSON.stringify(`\n${lines.join("\n")}\n`)}); process.exit(0); });`;
  assert.deepEqual(
    (await run({ "a.test.js": code })).found.map(({ code: is, test: name }) => [is, name]),
    [["conformance.no_answer", "writes"]],
  );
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

  test("S-053.1: only the test that hangs is left out, and not another one of the same name", async () => {
    const hangs = `async () => { call("begun"); await new Promise(() => setInterval(() => {}, 1000)); }`;
    const code = `import { describe } from "node:test";
      test("saves", ${hangs});
      test("saves", () => { throw new Error("the second ran"); });
      describe("shop", () => { test("saves", () => { throw new Error("nested ran"); }); });`;
    const { found } = await run({ "a.test.js": code }, [postgres], { ...usual, callMs: 300 });
    assert.deepEqual(
      found.map(({ code: is, test: name, answers }) => [is, name, answers?.[0]?.[1]]),
      [
        ["conformance.test_failed", "saves", "the second ran"],
        ["conformance.test_failed", "shop > saves", "nested ran"],
        ["conformance.no_answer", "saves", undefined],
      ],
    );
  });

  test("S-053.1: a file that waits before its last test runs that one too, and one that never goes on has failed", async () => {
    const files = {
      "a.test.js": `test("one", asked); await new Promise((done) => setTimeout(done, 600));
        test("two", () => { throw new Error("two ran"); });`,
      "b.test.js": `test("one", asked); await new Promise(() => {});`,
    };
    const { found } = await run(files);
    assert.deepEqual(
      found.map(({ file, code, says }) => [file, code, says]),
      [
        ["a.test.js", "conformance.test_failed", "The test fails on postgres 16.15."],
        [
          "b.test.js",
          "conformance.no_answer",
          "The process ended before the tests of the file were over on postgres 16.15.",
        ],
      ],
    );
  });

  test("S-053.1: what goes wrong after the tests is told of the file, and once", async () => {
    const files = {
      "a.test.js": `import { after } from "node:test"; test("one", asked); after(() => { process.exit(0); });`,
      "b.test.js": `import { after } from "node:test"; test("one", asked); after(() => { throw new Error("no end"); });`,
      "c.test.js": `test("one", () => { asked(); setTimeout(() => { throw new Error("late"); }, 50); });`,
    };
    const { found } = await run(files);
    assert.deepEqual(
      found.map(({ file, test: name, says }) => [file, name, says]),
      [
        ["a.test.js", undefined, "The process ended before the tests of the file were over on postgres 16.15."],
        ["b.test.js", undefined, "The file fails after its tests on postgres 16.15."],
        ["c.test.js", undefined, "The file cannot be run on postgres 16.15."],
      ],
    );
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
