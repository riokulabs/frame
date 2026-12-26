// Which questions the rare values are asked with, and how a difference is named (RFC 33 rules 32 and 50). Without a database.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import type { Entry } from "../../src/conformance/comparable.ts";
import { rareProblem, tryRareValues } from "../../src/conformance/rare.ts";
import { comparisonsFor } from "../../src/conformance/rare-questions.ts";
import { makeTestReport, showTestReport } from "../../src/run-report/run-report.ts";

const fieldOf = (type: Field["type"], more: object = {}) =>
  ({ owner: "app", id: `fld_${type}`, name: type, type, required: false, unique: false, ...more }) as Field;
const collectionOf = (field: Field): Collection => ({
  ...{ owner: "app", id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", mode: "normal" },
  ...{ extendable: false, fields: [field], indexes: [], pointedAtBy: [] },
});
const ids = ["019b8d62-7a80-7000-8040-000000400000"];

test("S-053.2: each comparison of each type is asked, with every value, and a search names the records", () => {
  const text = fieldOf("string", { max: 20 });
  const isEmpty = { field: "string", op: "isEmpty" };
  const each = (op: string) => ["a", "A"].map((value) => ({ field: "string", op, value }));
  const searched = (op: string) => each(op).map((one) => ({ and: [{ field: "id", op: "in", value: ids }, one] }));
  assert.deepEqual(comparisonsFor(collectionOf(text), text, ["a", "A", null], ids), [
    ...[isEmpty, { not: isEmpty }, ...each("eq")],
    ...[["a"], ["A"], ["a", "A"]].map((value) => ({ field: "string", op: "in", value })),
    ...[...each("lt"), ...each("lte"), ...each("gt"), ...each("gte"), ...searched("contains"), ...each("startsWith")],
    ...[...each("ieq"), ...searched("icontains"), ...each("istartsWith")],
  ]);

  const equal = ["isEmpty", "eq", "in"];
  const order = ["lt", "lte", "gt", "gte"];
  const money = { amount: "1", currency: "ZZZ" };
  const states = [{ owner: "app", id: "st_open", name: "open" }];
  const types: readonly (readonly [Field, value: unknown, asked: Readonly<Record<string, readonly string[]>>])[] = [
    [fieldOf("text"), "a", { text: ["isEmpty", "contains", "startsWith"] }],
    ...(["integer", "bigint", "decimal", "date", "time", "datetime"] as const).map(
      (type) => [fieldOf(type), "1", { [type]: [...equal, ...order] }] as const,
    ),
    [fieldOf("number"), undefined, { number: [...equal, ...order] }],
    [fieldOf("float"), 1, { float: ["isEmpty", ...order] }],
    [fieldOf("boolean"), true, { boolean: ["isEmpty", "eq"] }],
    [fieldOf("enum", { options: ["a"] }), "a", { enum: equal }],
    [fieldOf("state", { states }), undefined, { state: equal }],
    [fieldOf("money"), money, { money: ["isEmpty", ...order], "money.currency": ["eq", "in"] }],
    [fieldOf("period"), {}, { period: ["isEmpty"] }],
    [fieldOf("zonedDatetime"), {}, { zonedDatetime: ["isEmpty"] }],
    [fieldOf("relation", { target: { owner: "app", id: "col_shop" } }), ids[0], { relation: equal }],
  ];
  for (const [field, value, asked] of types) {
    const found: Record<string, string[]> = {};
    for (const where of comparisonsFor(collectionOf(field), field, [value], ids)) {
      const [one] = "not" in where ? [where.not] : "and" in where ? (where.and as unknown[]).slice(1) : [where];
      const { field: name, op } = one as { readonly field: string; readonly op: string };
      found[name] = [...new Set([...(found[name] ?? []), op])];
    }
    assert.deepEqual(found, asked, field.type);
  }
});

const postgres = { name: "postgres", version: "16.15", environment: {}, clean: async () => {} };
const mariadb = { ...postgres, name: "mariadb", version: "11.8.10" };

test("S-053.2: a difference is named by what was compared, and told with the field, the value and both answers", () => {
  const [one, other] = ["1", "2"];
  const entry = (kind: "action" | "collection", sent: object, came: unknown): Entry => ({
    ...{ key: "call 1", call: 1, came },
    asked: { kind, owner: "app", name: kind === "action" ? "ticket.create" : "ticket", sent },
  });
  const page = (...records: readonly (readonly [id: string | undefined, code: string])[]) => ({
    records: records.map(([id, code]) => ({ id, version: 1, code })),
    more: false,
  });
  const refused = (code: string) => ({ code, message: "No." });
  const byId = { from: "ticket", where: { field: "id", op: "eq", value: one }, limit: 1 };
  const list = { from: "ticket", sort: ["code"], limit: 200 };
  const problems = (isUnique: boolean, first: Entry, second: Entry) =>
    rareProblem({ owner: "app", name: "ticket.code", collection: "ticket", isUnique }, [
      { place: postgres, entry: first },
      { place: mariadb, entry: second },
    ]);
  const thingOf = (kind: "action" | "collection", sent: object, cames: readonly [unknown, unknown], isUnique = false) =>
    problems(isUnique, entry(kind, sent, cames[0]), entry(kind, sent, cames[1]))[0]?.thing;
  const saved = { id: one, version: 1 };
  assert.deepEqual(
    [
      thingOf("collection", byId, [page([one, "a "]), page([one, "a"])]),
      thingOf("collection", { from: "ticket", where: { field: "code", op: "eq", value: "a" }, limit: 200 }, [
        page([one, "a"]),
        page([one, "a"], [other, "A"]),
      ]),
      thingOf("collection", list, [page([one, "A"], [other, "a"]), page([other, "a"], [one, "A"])]),
      thingOf("collection", list, [page([one, "a"], [other, "a"]), page([other, "a"], [one, "a"])]),
      thingOf("action", { code: "a " }, [saved, refused("data.duplicate")], true),
      thingOf("action", { code: "a " }, [saved, refused("input.invalid")]),
      thingOf("action", { code: "a" }, [refused("data.duplicate"), refused("data.conflict")], true),
    ],
    ["Values", "Comparisons", "Sorting", "Pages", "Unique values", "Errors", "Errors"],
  );

  const report = makeTestReport({
    ...{ test: "conformance", tried: { collections: 1, relations: 0, actions: 0, requests: 0 }, untested: [] },
    ...{ setups: [postgres, mariadb].map(({ name, version }) => ({ name, version, tried: true, counts: true })) },
    found: problems(true, entry("action", { code: "a " }, saved), entry("action", { code: "a " }, refused("no"))),
    secrets: [],
  });
  assert.equal(
    showTestReport(report),
    `conformance: failed
  postgres 16.15    tried
  mariadb 11.8.10   tried

error conformance.different: unique values
  ticket.code takes a value on one database that is there already on the other.
  Sent: { "code": "a " }
  postgres 16.15: { "id": "1", "version": 1 }
  mariadb 11.8.10: { "code": "no", "message": "No." }
  Where: app: collections["ticket"].fields["code"]
  Fix: make the answer the same on each database, or name the databases that the plugin supports.
`,
  );
});

test("S-053.2: a field that hangs or ends its process on one server is named and not compared, and the next ones are", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "rare-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // In place of the real process: it tells of four fields, and answers in the same way on both servers.
  const file = join(folder, "run.js");
  writeFileSync(
    file,
    `const { writeSync } = require("node:fs");
    const tell = (told) => writeSync(3, JSON.stringify(told) + "\\n");
    const { skip, only } = JSON.parse(process.env.APP_TEST_RARE);
    const isSecond = process.env.APP_TEST_SETUP === "2";
    tell({ open: true });
    for (const field of ["slow", "ends", "same", "differs"]) {
      const name = "ticket." + field;
      if (skip.includes(name) || only?.includes(name) === false) continue;
      tell({ begins: { owner: "app", name, collection: "ticket", isUnique: false } });
      if (isSecond && field === "slow") for (;;) {}
      if (isSecond && field === "ends") process.exit(3);
      const came = { version: isSecond && field === "differs" ? 2 : 1 };
      const asked = { kind: "action", name: "ticket.create", owner: "app", sent: { [field]: 1 } };
      tell({ written: { calls: [{ ...asked, came }], stored: [] } });
      tell({ ends: true });
    }
    tell({ over: true });`,
  );
  const setups = join(folder, "setups.json");
  const login = { host: "127.0.0.1", port: 1, user: "tests", password: "its password", database: "tests" };
  writeFileSync(setups, JSON.stringify(["postgres", "mariadb"].map((engine) => ({ engine, ...login }))));
  const cleaned: string[] = [];
  const placeOf = (one: typeof postgres, setup: string) => ({
    ...{ ...one, environment: { ...process.env, APP_TEST_SETUPS_FILE: setups, APP_TEST_SETUP: setup } },
    clean: async () => {
      cleaned.push(one.name);
    },
  });
  const { found, untested, left } = await tryRareValues(
    folder,
    [placeOf(postgres, "1"), placeOf(mariadb, "2")],
    1500,
    file,
  );
  assert.deepEqual(
    found.map((one) => ("problem" in one ? [] : [one.code, one.says, ...one.where])),
    [
      [
        ...["conformance.no_answer", "After 1.5 seconds, ticket.slow was not over on mariadb 11.8.10."],
        'app: collections["ticket"].fields["slow"]',
      ],
      [
        ...["conformance.no_answer", "The process ended before ticket.ends was over on mariadb 11.8.10."],
        'app: collections["ticket"].fields["ends"]',
      ],
      [
        ...["conformance.different", "ticket.differs gives back another value."],
        'app: collections["ticket"].fields["differs"]',
      ],
    ],
  );
  // Each process that was lost, and none of those that ended well.
  assert.deepEqual([untested, [...left], cleaned], [[], [], ["mariadb", "mariadb"]]);
});
