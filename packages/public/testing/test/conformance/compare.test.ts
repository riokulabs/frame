// What two databases answered to the same test, without a database (RFC 33 rules 28 to 31).
import assert from "node:assert/strict";
import { test } from "node:test";
import { callerFor, type Reached } from "../../src/app/caller.ts";
import type { AskedCall } from "../../src/app/heard.ts";
import { comparable } from "../../src/conformance/comparable.ts";
import { compareFile, notComparedIn } from "../../src/conformance/compare.ts";
import type { Written, WrittenCall } from "../../src/conformance/record.ts";
import { makeTestReport, showTestReport } from "../../src/run-report/run-report.ts";

const [acme, door, lamp] = ["000000000000", "000000400000", "000000800000"].map(
  (end) => `019b8d62-7a80-7000-8040-${end}`,
);
const byChance = (digit: string) =>
  `019b8d62-7a80-7${digit}${digit}${digit}-9${digit}${digit}${digit}-${digit.repeat(12)}`;
/** SHA-256 of `["<salt>",{"value":null},{"value":<the value>}]`, worked out with another program. */
const hashes = {
  a: {
    door: "sha256:c26a79182176ab2643954dbdc29f2b62865e5d14e41af557773e29254acd9d66",
    number: "sha256:efe8094009c5d531b82d290dcbbf51e85f99c6c63e3826d139057d5d3d638a8a",
  },
  b: {
    door: "sha256:8ba156ed232c767702011dc0438dda538257325500547b776afecadcbeb16641",
    number: "sha256:0f0eb0feada1fd56cbdd4aa997efb6f6c727efb896d9217aec76a5ed5e606543",
  },
};

/** The secret of a token, and the mark of a page: random in each run. */
const secret = (letter: string) => `fwt_${letter.repeat(107)}`;
const mark = (letter: string) => `test-page-mark.${letter.repeat(60)}`;

/** The same test in two runs: other IDs by chance, another mark and secret, another salt, a gap in the numbers, and the rows in another order. */
function runWith(salt: "a" | "b", second: number, chance: readonly string[], hash = hashes[salt].door): Written {
  const [one, two] = chance.map(byChance);
  const row = { workspace_id: acme, record: lamp, version: 1 };
  const kept = (value: unknown) => [{ value: null }, { value }, salt.repeat(32)];
  const tickets = [
    { id: door, title: "Door", key: one, number: 1 },
    { id: lamp, title: "Door", key: two, number: second },
  ];
  const about = { workspace: String(acme), numbers: [] };
  return {
    calls: [
      {
        ...{ kind: "action", owner: "app", name: "ticket.create", sent: { title: "Door", key: one } },
        came: { id: door, note: `made as ${two}, not ${one}` },
      },
      {
        ...{ kind: "collection", owner: "app", name: "ticket", sent: { from: "ticket" } },
        came: { records: [{ id: lamp, number: second }], total: 4, next: mark(salt) },
      },
      {
        ...{ kind: "collection", owner: "app", name: "ticket", sent: { from: "ticket", after: mark(salt) } },
        came: { records: [], next: mark(`${salt}x`) },
      },
      {
        ...{ kind: "action", owner: "core", name: "core.token.create", sent: { days: 1 } },
        came: { secret: secret(salt), last: { number: second } },
      },
    ],
    stored: [
      {
        ...{ ...about, table: "ticket", collection: { owner: "app", name: "ticket" } },
        numbers: [{ column: "number", name: "number", key: "app.fld_number" }],
        rows: salt === "a" ? tickets : tickets.toReversed(),
      },
      {
        ...{ ...about, table: "sys_change" },
        rows: [{ ...row, fields: { "app.fld_number": hashes[salt].number, "app.fld_title": hash } }],
      },
      {
        ...{ ...about, table: "sys_change_values" },
        rows: [{ ...row, values: { "app.fld_title": kept("Door"), "app.fld_number": kept(second) } }],
      },
    ],
  };
}

test("S-053.1: an ID, a mark and a secret made by chance, a gap in a number, a salt and the order of the rows are no difference", () => {
  const change = { workspace_id: acme, record: lamp, version: 1 };
  const expected = [
    {
      ...{ key: "call 1", call: 1 },
      asked: { kind: "action", owner: "app", name: "ticket.create", sent: { key: "<id 1>", title: "Door" } },
      came: { id: door, note: "made as <id 2>, not <id 1>" },
    },
    {
      ...{ key: "call 2", call: 2 },
      asked: { kind: "collection", owner: "app", name: "ticket", sent: { from: "ticket" } },
      // What is no field of the record stays as it is.
      came: { next: "<mark 1>", records: [{ id: lamp, number: "<number 2>" }], total: 4 },
    },
    {
      ...{ key: "call 3", call: 3 },
      asked: { kind: "collection", owner: "app", name: "ticket", sent: { after: "<mark 1>", from: "ticket" } },
      came: { next: "<mark 2>", records: [] },
    },
    {
      ...{ key: "call 4", call: 4 },
      asked: { kind: "action", owner: "core", name: "core.token.create", sent: { days: 1 } },
      came: { last: { number: "<number 2>" }, secret: "<secret 1>" },
    },
    {
      ...{ key: `ticket in ${acme}`, table: { table: "ticket", collection: { owner: "app", name: "ticket" } } },
      came: [
        { id: door, key: "<id 1>", number: "<number 1>", title: "Door" },
        { id: lamp, key: "<id 2>", number: "<number 2>", title: "Door" },
      ],
    },
    {
      ...{ key: `sys_change in ${acme}`, table: { table: "sys_change" } },
      came: [{ ...change, fields: { "app.fld_number": "right", "app.fld_title": "right" } }],
    },
    {
      ...{ key: `sys_change_values in ${acme}`, table: { table: "sys_change_values" } },
      came: [
        {
          ...change,
          values: {
            "app.fld_number": [{ value: null }, { value: "<number 2>" }],
            "app.fld_title": [{ value: null }, { value: "Door" }],
          },
        },
      ],
    },
  ];
  assert.deepEqual(comparable(runWith("a", 4, ["3", "5"])), expected);
  assert.deepEqual(comparable(runWith("b", 2, ["e", "c"])), expected);
});

const postgres = { name: "postgres", version: "16.15" };
const mariadb = { name: "mariadb", version: "11.8.10" };
const newer = { name: "postgres", version: "18.1" };
const called = (name: string, came: unknown, sent: unknown = {}): WrittenCall => ({
  ...{ kind: "action", owner: "overdue", name, sent, came },
});
const writes = (...calls: readonly WrittenCall[]): Written => ({ calls, stored: [] });

/** What is written down of a message whose body is sent as bytes. */
async function sentAsBytes(text: string): Promise<AskedCall> {
  const written: AskedCall[] = [];
  const reached: Reached = { origin: "http://localhost", fetch: async () => new Response(null, { status: 204 }) };
  const { post } = callerFor(reached, { workspaceId: String(acme) }, (asked, work) => {
    written.push(asked);
    return work();
  });
  await post("/rentals/close?now=1", { body: new TextEncoder().encode(text) });
  return written[0] ?? assert.fail("nothing was written down");
}

test("S-053.1: the first difference of each test is told with what was sent and each answer, and without a secret", async () => {
  const asked = await sentAsBytes("key=the-secret");
  const run = (rentals: readonly string[], text: string) =>
    new Map([
      ["1:late", writes(called("rental.create", { id: door }), called("overdue.list", { rentals }), called("a", text))],
      ["1:wrong", writes({ ...asked, came: { status: 400, type: "text/plain", body: text } })],
    ]);
  const ran = new Map([
    [postgres, run([String(door)], "no")],
    [mariadb, run([], "No")],
    [newer, run([String(door)], "no")],
  ]);
  const { found, untested } = await compareFile("overdue.test.ts", ran, async (place) => ran.get(place) ?? new Map());
  assert.deepEqual(untested, []);
  const report = makeTestReport({
    ...{ test: "conformance", tried: { collections: 0, relations: 0, actions: 0, requests: 4 }, untested, found },
    ...{ setups: [...ran.keys()].map((one) => ({ ...one, tried: true, counts: true })), secrets: ["the-secret"] },
  });
  assert.equal(
    showTestReport(report),
    `conformance: failed
  postgres 16.15    tried
  postgres 18.1     tried
  mariadb 11.8.10   tried

error conformance.different: the author's tests
  overdue.list gives different answers.
  Test: overdue.test.ts, "late", call 2
  Sent: {}
  postgres 16.15: { "rentals": ["${door}"] }
  postgres 18.1: { "rentals": ["${door}"] }
  mariadb 11.8.10: { "rentals": [] }
  Where: overdue: actions["overdue.list"]
  Fix: make the answer the same on each database, or name the databases that the plugin supports.

error conformance.different: the author's tests
  POST /rentals/close gives different answers.
  Test: overdue.test.ts, "wrong", call 1
  Sent: { "address": "/rentals/close?now=1", "body": "key=[secret]", "headers": {} }
  postgres 16.15: { "body": "no", "status": 400, "type": "text/plain" }
  postgres 18.1: { "body": "no", "status": 400, "type": "text/plain" }
  mariadb 11.8.10: { "body": "No", "status": 400, "type": "text/plain" }
  Where: POST /rentals/close
  Fix: make the answer the same on each database, or name the databases that the plugin supports.
`,
  );
});

test("(S) S-053.1: a wrong hash in one row of the history is a difference, though every answer is the same", async () => {
  const ran = new Map([
    [postgres, new Map([["1:renames", runWith("a", 4, ["3", "5"])]])],
    [mariadb, new Map([["1:renames", runWith("b", 2, ["e", "c"], hashes.a.door)]])],
  ]);
  const { found } = await compareFile("a.test.ts", ran, async (place) => ran.get(place) ?? new Map());
  const row = (title: string) => ({
    ...{ workspace_id: acme, record: lamp, version: 1 },
    fields: { "app.fld_number": "right", "app.fld_title": title },
  });
  assert.deepEqual(
    found.map(({ code, says, where, answers }) => ({ code, says, where, answers })),
    [
      {
        ...{ code: "conformance.different", says: "The history that is stored differs.", where: ["table sys_change"] },
        answers: [
          { ...postgres, answer: row("right") },
          { ...mariadb, answer: row("wrong") },
        ],
      },
    ],
  );
});

test("S-053.1: a mark that the app makes itself is an answer like every other one", async () => {
  const run = (next: string) => new Map([["1:turns", writes(called("overdue.list", { rentals: [], next }))]]);
  const [one, other] = ["x", "y"].map((letter) => letter.repeat(60));
  const ran = new Map([
    [postgres, run(String(one))],
    [mariadb, run(String(other))],
  ]);
  const { found } = await compareFile("a.test.ts", ran, async (place) => ran.get(place) ?? new Map());
  assert.deepEqual(
    found.map(({ answers }) => answers?.map(({ answer }) => answer)),
    [
      [
        { next: one, rentals: [] },
        { next: other, rentals: [] },
      ],
    ],
  );
});

test("S-053.1: a test of which only one database told something is not compared, and the result stays", () => {
  const written = writes(called("overdue.list", {}));
  const testsNotCompared = notComparedIn([
    new Map([
      [
        postgres,
        new Map([
          ["1:both", written],
          ["1:one", written],
        ]),
      ],
      [mariadb, new Map([["1:both", written]])],
    ]),
    new Map([[postgres, new Map([["1:alone", written]])]]),
  ]);
  assert.deepEqual(testsNotCompared, [{ tests: 1, why: "only one database has answers of it" }]);
  const { result } = makeTestReport({
    ...{
      test: "conformance",
      tried: { collections: 0, relations: 0, actions: 0, requests: 3 },
      untested: [],
      found: [],
    },
    ...{ setups: [postgres, mariadb].map((one) => ({ ...one, tried: true, counts: true })), secrets: [] },
    testsNotCompared,
  });
  assert.equal(result, "passed");
});
