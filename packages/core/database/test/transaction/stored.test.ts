import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { MysqlQueryCompiler, type OperationNode, PostgresQueryCompiler, ValueNode } from "kysely";
import type { Engine, Forms } from "../../src/connect/connect.ts";
import { asParameter, fromDriver, sqlOf, stored } from "../../src/transaction/values.ts";

type Form = keyof Forms;
const compilers = { postgres: PostgresQueryCompiler, mariadb: MysqlQueryCompiler };

const nested = (levels: number): Json => JSON.parse("[".repeat(levels) + "]".repeat(levels));

/** What reaches the server: the text of the part, and its values. */
function sent(engine: Engine, form: Form, value: unknown): readonly unknown[] {
  const part = stored(form, value as Forms[Form]).toOperationNode();
  const node = sqlOf(engine, part as ValueNode);
  // The compiler takes a part of a statement too, though its type names only whole ones.
  const { sql, parameters } = new compilers[engine]().compileQuery(node as never, { queryId: "test" });
  return [sql, ...parameters];
}

const same = (value: unknown) => ({ postgres: ["$1", value], mariadb: ["?", value] });
const cast = (value: string, type: string) => ({ postgres: ["$1", value], mariadb: [`cast(? as ${type})`, value] });

test("RFC 16 rules 38, 40 and 59: stored gives each server a text that it reads without a loss", () => {
  const expected: readonly (readonly [Form, unknown, Record<Engine, readonly unknown[]>])[] = [
    [
      "datetime",
      "2026-12-22T10:00:00Z",
      { postgres: ["$1", "2026-12-22T10:00:00.000Z"], mariadb: ["?", "2026-12-22 10:00:00.000"] },
    ],
    [
      "datetime",
      "9999-12-31T23:59:59.99Z",
      { postgres: ["$1", "9999-12-31T23:59:59.990Z"], mariadb: ["?", "9999-12-31 23:59:59.990"] },
    ],
    // No clock in Berlin shows this time.
    ["localDatetime", "2026-03-29T02:30:00", same("2026-03-29 02:30:00")],
    ["bigint", "-9223372036854775808", cast("-9223372036854775808", "signed")],
    ["bigint", "9223372036854775807", cast("9223372036854775807", "signed")],
    ["decimal", "12.50", cast("12.50", "decimal(38, 2)")],
    ["decimal", "-7", cast("-7", "decimal(38, 0)")],
    ["decimal", `0.${"9".repeat(38)}`, cast(`0.${"9".repeat(38)}`, "decimal(38, 38)")],
    ["json", { b: [1, -0, 1e300, null, "\\\u{1f600}"] }, same('{"b":[1,0,1e+300,null,"\\\\\u{1f600}"]}')],
    ["json", JSON.parse('{"__proto__":{"a":1}}'), same('{"__proto__":{"a":1}}')],
    ["json", Object.assign(Object.create(null), { a: 1 }), same('{"a":1}')],
    ["json", "null", same('"null"')],
    ["json", nested(31), same("[".repeat(31) + "]".repeat(31))],
    ["json", null, same(null)],
    ["bigint", null, same(null)],
    ["decimal", null, same(null)],
    ["datetime", null, same(null)],
  ];
  for (const [form, value, { postgres, mariadb }] of expected) {
    assert.deepEqual(sent("postgres", form, value), postgres, `${form} ${JSON.stringify(value)}`);
    assert.deepEqual(sent("mariadb", form, value), mariadb, `${form} ${JSON.stringify(value)}`);
  }
});

test("RFC 16 rules 40 and 58: stored refuses what a server would change, and does not show it", () => {
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  const refused: Partial<Record<Form, readonly unknown[]>> = {
    datetime: ["2026-02-30T10:00:00Z", "2026-12-22T10:00:00", "2026-12-22T10:00:00.0000Z", new Date(0), 0, ""],
    localDatetime: [
      "2026-12-22T10:00:00Z",
      "2026-12-22 10:00:00",
      "2026-12-22T24:00:00",
      "2026-12-22T10:00:00.5",
      undefined,
    ],
    bigint: ["9223372036854775808", "1.0", "1e3", "x", 1, 1n],
    decimal: ["1e3", "NaN", ".5", "9".repeat(39), `0.${"9".repeat(39)}`, 12.5, ""],
    json: [
      ...["secret\0", { "secret\0": 1 }, [["secret\0"]], "\ud800", { "\udc00": 1 }],
      ...[
        Number.NaN,
        [Number.POSITIVE_INFINITY],
        undefined,
        { a: undefined },
        new Array(1),
        1n,
        () => 1,
        nested(32),
        cyclic,
      ],
      ...[new Date(0), new Map(), { toJSON: () => 1 }],
    ],
  };
  for (const [form, values] of Object.entries(refused)) {
    for (const value of values) {
      assert.throws(
        () => stored(form as Form, value as never),
        (error) => error instanceof TypeError && !error.message.includes("secret"),
        `${form} ${typeof value === "object" ? "object" : String(value)}`,
      );
    }
  }
  assert.throws(() => stored("text" as Form, "a"), TypeError);
});

test("RFC 16 rules 40, 41 and 58: a value beside stored is one that both servers keep as it is", () => {
  const kept = ["", "a  ", "é", "e\u0301", "\u{1f600}", 0, 5e-324, 1e308, -1.5, true, false, null];
  assert.deepEqual(kept.map(asParameter), kept);
  assert.ok(Object.is(asParameter(-0), 0));
  const imitation = { form: "json", value: "1" };
  const refused = [Number.NaN, Number.NEGATIVE_INFINITY, "a\0", "\ud800", undefined, 1n, new Date(0), [], imitation];
  for (const value of refused) {
    assert.throws(() => asParameter(value), TypeError, typeof value);
  }
  // Written by hand: only the very object that stored made counts.
  const byHand = ValueNode.create(imitation);
  assert.equal(sqlOf("mariadb", byHand), byHand);
  const copied = { ...(stored("json", 1).toOperationNode() as ValueNode) };
  assert.deepEqual((sqlOf("mariadb", copied) as OperationNode & { value: unknown }).value, "1");
});

test("RFC 16 rules 38 and 39: what either driver gives has one form", () => {
  const expected: readonly (readonly [Form, readonly unknown[], unknown])[] = [
    ["id", ["0198f0a0-0000-7000-8000-00000000000a"], "0198f0a0-0000-7000-8000-00000000000a"],
    ["text", ["a  "], "a  "],
    ["integer", ["9007199254740991", 9007199254740991n], 9007199254740991],
    ["integer", ["-9007199254740991", -9007199254740991n], -9007199254740991],
    ["bigint", ["-9223372036854775808", -9223372036854775808n], "-9223372036854775808"],
    ["decimal", ["12.50"], "12.50"],
    ["float", [5e-324], 5e-324],
    ["boolean", [true, 1, 1n], true],
    ["boolean", [false, 0, 0n], false],
    ["date", ["0001-01-01"], "0001-01-01"],
    ["time", ["23:59:59"], "23:59:59"],
    [
      "datetime",
      ["2026-12-22 10:00:00.5+00", "2026-12-22 10:00:00.500+00", "2026-12-22 10:00:00.500"],
      "2026-12-22T10:00:00.500Z",
    ],
    ["datetime", ["0001-01-01 00:00:00+00", "0001-01-01 00:00:00.000"], "0001-01-01T00:00:00.000Z"],
    ["localDatetime", ["2026-03-29 02:30:00", "2026-03-29 02:30:00.000"], "2026-03-29T02:30:00"],
    ["json", ['{"a": [1, null]}'], { a: [1, null] }],
    ["json", ["null"], null],
  ];
  for (const [form, given, value] of expected) {
    for (const one of given) {
      assert.deepEqual(fromDriver(form, one), value, `${form} ${String(one)}`);
    }
    assert.equal(fromDriver(form, null), null, form);
  }
});

test("RFC 16 rules 38 and 43: what has not the form of its column is an error without the value", () => {
  const wrong: Partial<Record<Form, readonly unknown[]>> = {
    text: [7, undefined],
    integer: ["9007199254740992", -9007199254740992n, "1.5", "", 1.5],
    bigint: ["1.5", 1],
    decimal: ["NaN", 12.5],
    float: [Number.NaN, "1.5"],
    boolean: [2, "t"],
    date: ["12/22/2026", "0000-00-00", "2026-00-10", "2026-12-00", "infinity", "0044-03-15 BC"],
    time: ["838:59:59", "-01:00:00", "24:00:00"],
    // Another time zone, or another way of writing: a setting of the session was lost.
    datetime: ["2026-12-22 10:00:00+02", "12/22/2026 10:00:00.5 UTC", "0000-00-00 00:00:00.000"],
    localDatetime: ["2026-12-22 10:00:00.500"],
    json: ["{", '{"a":[1e400]}', { a: 1 }],
  };
  for (const [form, values] of Object.entries(wrong)) {
    for (const value of values) {
      assert.throws(
        () => fromDriver(form as Form, value),
        {
          name: "DatabaseError",
          code: "database.failed",
          message: `The database gave a value that is no ${form}. Look whether something else than the framework changed this table.`,
        },
        `${form} ${String(value)}`,
      );
    }
  }
});
