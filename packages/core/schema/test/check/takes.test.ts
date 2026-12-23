// What one schema file may say about the things that a record takes (RFC 40 rules 1 and 4 to 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import { customer, problemsIn } from "../support/schema-folders.ts";

const [invalid, missing, unknown] = ["schema.invalid_value", "schema.missing_key", "schema.unknown_key"];
const check = async (takes: unknown) =>
  (await problemsIn({ "schema/a.json": JSON.stringify({ ...customer, takes }) })).map(([code, ...where]) => [
    code,
    ...where.map((at) => at[1]),
  ]);
const entry = { id: "tak_tent", thing: "tent" };
const entries = (count: number) => Array.from({ length: count }, (_, at) => ({ ...entry, id: `tak_${at}` }));

test("RFC 40 rules 1, 4 and 5: a file may have 1 to 5 entries with these keys", async () => {
  for (const takes of [
    entries(1),
    entries(5),
    [{ ...entry, during: "stay", after: 1 }],
    [{ ...entry, during: "stay", after: 525_600, value: "size" }],
    [{ ...entry, of: "seats" }],
    [{ ...entry, during: "stay", after: 30, of: "seats", amount: "people" }],
  ]) {
    assert.deepEqual(await check(takes), [], JSON.stringify(takes));
  }
});

test("RFC 40 rules 1 and 4 to 7: refuses each entry that cannot be right, at its key", async () => {
  const cases: [what: string, takes: unknown, code: string, place: string][] = [
    ["no list", entry, invalid, "takes"],
    ["none", [], invalid, "takes"],
    ["six", entries(6), invalid, "takes"],
    ["no object", ["tent"], invalid, "takes[0]"],
    ["no ID", [{ thing: "tent" }], missing, "takes[0]"],
    ["no thing", [{ id: "tak_tent" }], missing, "takes[0]"],
    ["an unknown key", [{ ...entry, before: 5 }], unknown, 'takes[0]["before"]'],
    ["the ID of a field", [{ ...entry, id: "fld_tent" }], invalid, "takes[0].id"],
    ["an ID with nothing after its beginning", [{ ...entry, id: "tak_" }], invalid, "takes[0].id"],
    ...["thing", "during", "of", "value"].map((key): [string, unknown, string, string] => [
      `no name in ${key}`,
      [{ ...entry, [key]: "The Tent" }],
      ...([invalid, `takes[0].${key}`] as const),
    ]),
    ["no name in amount", [{ ...entry, of: "seats", amount: 2 }], invalid, "takes[0].amount"],
    ...[0, 525_601, 1.5, "30"].map((after): [string, unknown, string, string] => [
      `after ${after}`,
      [{ ...entry, during: "stay", after }],
      ...([invalid, "takes[0].after"] as const),
    ]),
    ["after without during", [{ ...entry, after: 30 }], invalid, "takes[0].after"],
    ["amount without of", [{ ...entry, amount: "people" }], invalid, "takes[0].amount"],
    ["value beside of", [{ ...entry, of: "seats", value: "size" }], invalid, "takes[0].value"],
  ];
  for (const [what, takes, ...expected] of cases) {
    assert.deepEqual(await check(takes), [expected], what);
  }
});
