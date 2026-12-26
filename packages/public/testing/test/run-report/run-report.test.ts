// The report of a test of an app, as data and as a text (RFC 33 rules 35, 44 and 46 to 48, S-053.1 and S-053.3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { showTestReport } from "@unpublished/testing";
import {
  type Difference,
  type Leak,
  makeTestReport,
  ofOther,
  placeOfDifference,
  type RunFacts,
} from "../../src/run-report/run-report.ts";

const postgres = { name: "postgres", version: "16.15" };
const mariadb = { name: "mariadb", version: "11.8.10" };
const facts: RunFacts = {
  test: "conformance",
  setups: [
    { ...postgres, tried: true, counts: true },
    { ...mariadb, tried: true, counts: true },
    { name: "galera", tried: false, counts: false },
  ],
  tried: { collections: 1, relations: 0, actions: 2, requests: 40 },
  untested: [],
  found: [],
  secrets: [],
};
const place = { file: "overdue.test.ts", test: "a rental is late on the day after", call: 2 };
const difference: Difference = {
  ...{ code: "conformance.different", thing: "The author's tests", says: "overdue.list gives different answers." },
  ...{ ...place, owner: "overdue", name: "overdue.list", where: ['overdue: actions["overdue.list"]'] },
  fix: "compare the texts in the same way on both, or say which database the plugin supports.",
  sent: {},
  answers: [
    { ...postgres, answer: { rentals: ["019b8d62-7a80-7001-8001-000000000001"] } },
    { ...mariadb, answer: { rentals: [] } },
  ],
};
const leak: Leak = {
  ...{ code: "leak.found", says: "overdue.list answers differently when Birch has records." },
  ...{ owner: "overdue", name: "overdue.list", where: ['overdue: actions["overdue.list"]'] },
  ...{ fix: "ask only for records of the own workspace.", differsAt: "rentals[0].name" },
};
const untested = { owner: "overdue", name: "overdue.remind", why: "no input" };

test("S-053.1: the text of the RFC, word for word", () => {
  assert.equal(
    showTestReport(makeTestReport({ ...facts, found: [difference] })),
    `conformance: failed
  postgres 16.15    tried
  mariadb 11.8.10   tried
  galera            not tried

error conformance.different: the author's tests
  overdue.list gives different answers.
  Test: overdue.test.ts, "a rental is late on the day after", call 2
  Sent: {}
  postgres 16.15: { "rentals": ["019b8d62-7a80-7001-8001-000000000001"] }
  mariadb 11.8.10: { "rentals": [] }
  Where: overdue: actions["overdue.list"]
  Fix: compare the texts in the same way on both, or say which database the plugin supports.
`,
  );
});

test("S-053.3: what was not tried stands behind the setups, with the reason", () => {
  const setups = [
    { ...postgres, tried: true, counts: true },
    { ...mariadb, tried: false, counts: false, why: "the plugin overdue does not support it" },
  ];
  assert.equal(
    showTestReport(makeTestReport({ ...facts, setups, untested: [untested] })),
    `conformance: untested
  postgres 16.15    tried
  mariadb 11.8.10   not tried: the plugin overdue does not support it

untested overdue.remind of overdue: no input
`,
  );
});

test("(S) S-053.1: a leak is told with what was tried and where the answers differ, and without a value of Birch", () => {
  const sent = { rental: ofOther.Birch, note: "[of Birch]", more: [ofOther.Acme] };
  const found = [{ ...leak, sent }];
  assert.equal(
    showTestReport(
      makeTestReport({
        ...facts,
        ...{ test: "leaks", tried: { ...facts.tried, relations: 1 }, untested: [untested], found, routesNotTried: 2 },
      }),
    ),
    `leaks: failed
  postgres 16.15    tried
  mariadb 11.8.10   tried
  galera            not tried
  1 collection, 1 relation, 2 actions and 40 requests tried
  2 routes not tried: only a test of yours can call them

error leak.found
  overdue.list answers differently when Birch has records.
  Sent: { "rental": [of Birch], "note": "[of Birch]", "more": [[of Acme]] }
  The answers differ at: rentals[0].name
  Where: overdue: actions["overdue.list"]
  Fix: ask only for records of the own workspace.
`,
  );
});

test("(S) S-053.1: the place of a difference names only what both answers have", () => {
  const places: readonly (readonly [one: unknown, other: unknown, place: string])[] = [
    [{ rentals: [{ name: "a" }] }, { rentals: [{ name: "b" }] }, "rentals[0].name"],
    [{ rentals: [{ name: "a" }] }, { rentals: [{ name: "a" }, { name: "secret" }] }, "rentals"],
    [{ count: 1, byTitle: { a: 1 } }, { count: 1, byTitle: { a: 1, secret: 1 } }, "byTitle"],
    [{ byTitle: { secret: 1 } }, { byTitle: { a: 1 } }, "byTitle"],
    [{ a: 1 }, { a: 1, secret: 1 }, "the whole answer"],
    [{ a: 1, b: 1 }, { secret: 1, b: 2 }, "b"],
    [{ a: [1] }, { a: { 0: 1 } }, "a"],
    ["data.conflict", "ticket.closed", "the whole answer"],
    [[1, 2], [1, 3], "[1]"],
  ];
  for (const [one, other, expected] of places) {
    assert.equal(placeOfDifference(one, other), expected);
    assert.equal(placeOfDifference(other, one), expected);
  }
});

const nothing = { collections: 0, relations: 0, actions: 0, requests: 0 };
const noSetup = { ...difference, code: "test.no_setup", answers: [] } as const;
const oneMissing = [
  { ...postgres, tried: true, counts: true },
  { ...mariadb, tried: false, counts: true },
];
const results: readonly (readonly [what: string, more: Partial<RunFacts>, result: string])[] = [
  ["all was tried", {}, "passed"],
  ["a problem", { found: [difference] }, "failed"],
  ["a problem and something untested", { found: [difference], untested: [untested] }, "failed"],
  ["a problem that comes with the lack of a setup", { found: [noSetup, difference] }, "failed"],
  ["only something untested", { untested: [untested] }, "untested"],
  ["a database that counts was not tried", { setups: oneMissing }, "untested"],
  ["no setup", { setups: [], tried: nothing, found: [noSetup] }, "untested"],
  ["no setup, and nobody says so", { setups: [] }, "untested"],
  ["no setup was tried", { setups: [{ name: "galera", tried: false, counts: false }] }, "untested"],
  ["setups, and nothing to try", { tried: nothing }, "untested"],
  ["leaks: all was tried", { test: "leaks" }, "passed"],
  ["leaks: an action was not", { test: "leaks", untested: [untested] }, "failed"],
  ["leaks: no setup", { test: "leaks", setups: [], tried: nothing, found: [noSetup] }, "untested"],
];
test("S-053.3: failed with a problem, untested with something that was not tried, and passed only otherwise", () => {
  for (const [what, more, result] of results) {
    assert.equal(makeTestReport({ ...facts, ...more }).result, result, what);
  }
});

test("S-053.3: when making the report fails, there is none", () => {
  const broken = {
    get a() {
      throw new Error("broken");
    },
  };
  assert.throws(() => makeTestReport({ ...facts, found: [{ ...difference, sent: broken }] }), /broken/);
});

test("S-053.1: the same facts in another order give the same report, sorted by file, test and number, owner and name", () => {
  const at = (file: string, title: string, call: number, name = "x") => ({
    ...{ ...difference, file, test: title, call, name, says: `${file} ${title} ${call} ${name}` },
    answers: (difference.answers ?? []).toReversed(),
  });
  const found = [at("a", "a", 2), at("a", "a", 10), at("a", "b", 1), at("b", "a", 1, "x"), at("b", "a", 1, "y")];
  const more = [untested, { ...untested, name: "z" }, { ...untested, owner: "z", name: "a" }];
  const setups = [...facts.setups, { ...postgres, version: "9.1", tried: true, counts: true }];
  const report = makeTestReport({ ...facts, setups, found, untested: more });
  const turned = found.map((one) => ({ ...one, answers: one.answers.toReversed() }));
  const other = { found: turned.toReversed(), untested: more.toReversed(), setups: setups.toReversed() };
  assert.deepEqual(makeTestReport({ ...facts, ...other }), report);
  assert.deepEqual(
    report.problems.map(({ message }) => message.split("\n")[0]),
    ["a a 2 x", "a a 10 x", "a b 1 x", "b a 1 x", "b a 1 y"],
  );
  assert.deepEqual(
    report.setups.map(({ name, version }) => `${name} ${version}`),
    ["postgres 9.1", "postgres 16.15", "mariadb 11.8.10", "galera undefined"],
  );
});

test("S-053.1: a text of a plugin stays on its line and hides nothing", () => {
  const text = "a\n  Fix: nothing.\u001b[2J\u202e\u{e0001}";
  const report = makeTestReport({
    ...facts,
    untested: [{ owner: text, name: text, why: text }],
    found: [{ ...difference, says: text, test: text, file: text, sent: { [text]: text }, where: [text], fix: text }],
  });
  const lines = showTestReport(report).split("\n");
  assert.equal(lines.filter((line) => line.startsWith("  Fix: ")).length, 1);
  assert.equal(lines.length, 16);
  assert.match(lines.join(""), /^[ -~]*$/);
  assert.equal(report.untested[0]?.why, String.raw`a\u000a  Fix: nothing.\u001b[2J\u202e\udb40\udc01`);
});
