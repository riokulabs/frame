import assert from "node:assert/strict";
import { test } from "node:test";
import { CastNode, DataTypeNode, type OperationNode, RawNode, ValueNode } from "kysely";
import type { Engine } from "../../src/connect/connect.ts";
import { forbiddenPart } from "../../src/transaction/transaction.ts";
import { builders, treeOf } from "../support/statements.ts";

const five = ValueNode.create("5");
const signed = RawNode.createWithSql("signed");
const expression = (node: OperationNode) => ({ expressionType: undefined, toOperationNode: () => node });
/** What is forbidden when this stands beside a column. */
const beside = (engine: Engine, node: OperationNode) =>
  forbiddenPart(treeOf(builders[engine].selectFrom("ticket").select("id").where("n", "=", expression(node))), engine);

test("RFC 16 rule 56, RFC 21 rule 29: MariaDB takes the cast of a value to signed or decimal(38, s)", () => {
  for (const type of ["signed", "decimal(38, 0)", "decimal(38, 9)", "decimal(38, 38)"]) {
    const cast = CastNode.create(five, RawNode.createWithSql(type));
    assert.equal(beside("mariadb", cast), undefined, type);
    assert.equal(beside("postgres", cast), "BinaryOperationNode.rightOperand", type);
  }
  const { mariadb } = builders;
  const cast = expression(CastNode.create(five, signed));
  for (const statement of [
    mariadb.selectFrom("ticket").select("id").where("n", "in", [cast, cast]),
    mariadb.insertInto("ticket").values({ n: cast }),
    mariadb.updateTable("ticket").set({ n: cast }),
  ]) {
    assert.equal(forbiddenPart(treeOf(statement), "mariadb"), undefined, statement.compile().sql);
  }
});

test("RFC 16 rule 57: a cast to anything else, or of anything but a value, is refused", () => {
  const types = ["SIGNED", "char", "unsigned", "signed) or (1", "signed\n", "decimal(38,2)", "decimal(38, 39)"];
  for (const type of [...types, "decimal(10, 2)", "decimal(38, 2), 1", ""]) {
    assert.equal(beside("mariadb", CastNode.create(five, RawNode.createWithSql(type))), "RawNode.sqlFragments", type);
  }
  const more = RawNode.create(["signed", ""], [five]);
  assert.equal(beside("mariadb", CastNode.create(five, more)), "RawNode.sqlFragments");
  assert.equal(beside("mariadb", CastNode.create(five, RawNode.create(["signed"], [five]))), "RawNode.parameters");
  assert.equal(beside("mariadb", CastNode.create(five, DataTypeNode.create("text"))), "CastNode.dataType");
  assert.equal(beside("mariadb", CastNode.create(signed, signed)), "CastNode.expression");
  assert.equal(beside("mariadb", CastNode.create(CastNode.create(five, signed), signed)), "CastNode.expression");
  assert.equal(beside("mariadb", signed), "BinaryOperationNode.rightOperand");
  const inText = { ...ValueNode.create("5 as char) or (1"), immediate: true };
  assert.equal(beside("mariadb", CastNode.create(inText, signed)), "CastNode.expression");
});

test("RFC 16 rule 57: the cast of the builder is refused on both servers", () => {
  for (const [engine, part] of [
    ["postgres", "AliasNode.node"],
    ["mariadb", "CastNode.expression"],
  ] as const) {
    const cast = builders[engine].selectFrom("ticket").select((e) => e.cast("n", "text").as("s"));
    assert.equal(forbiddenPart(treeOf(cast), engine), part);
  }
});
