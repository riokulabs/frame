import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "kysely";
import { forbiddenPart } from "../../src/transaction/transaction.ts";
import { type Builder, builders, type Statement, treeOf } from "../support/statements.ts";

const some = (build: Builder) => build.selectFrom("ticket").select("id");
const row = { id: "1", n: 1 };
type Refused = [statement: Statement, part: string];
/** What the builder offers and the list does not, with the part that is named. */
const badStatements = (build: Builder): Record<string, Refused> => ({
  "a change of a table": [build.schema.dropTable("ticket"), "the statement"],
  "a new table": [build.schema.createTable("x").addColumn("id", "text"), "the statement"],
  "a whole query as text": [{ compile: () => sql`select * from ticket`.compile(build) }, "the statement"],
  merge: [build.mergeInto("ticket").using("team", "team.id", "ticket.id").whenMatched().thenDelete(), "the statement"],
  with: [
    build
      .with("x", (inner) => some(inner as Builder))
      .selectFrom("x")
      .select("id"),
    "SelectQueryNode.with",
  ],
  returning: [build.insertInto("ticket").values(row).returning("id"), "InsertQueryNode.returning"],
  "returning of an update": [build.updateTable("ticket").set({ n: 1 }).returning("id"), "UpdateQueryNode.returning"],
  "returning of a delete": [build.deleteFrom("ticket").returning("id"), "DeleteQueryNode.returning"],
  ignore: [build.insertInto("ticket").ignore().values(row), "InsertQueryNode.orAction"],
  replace: [build.replaceInto("ticket").values(row), "InsertQueryNode.replace"],
  "on conflict": [
    build
      .insertInto("ticket")
      .values(row)
      .onConflict((on) => on.column("id").doNothing()),
    "InsertQueryNode.onConflict",
  ],
  "on duplicate key update": [
    build.insertInto("ticket").values(row).onDuplicateKeyUpdate({ n: 1 }),
    "InsertQueryNode.onDuplicateKey",
  ],
  "an insert from a query": [
    build.insertInto("ticket").columns(["id"]).expression(some(build)),
    "InsertQueryNode.values",
  ],
  "a missing value in one row": [build.insertInto("ticket").values([row, { id: "2" }]), "ValueListNode.values"],
  "an update from another table": [build.updateTable("ticket").from("team").set({ n: 1 }), "UpdateQueryNode.from"],
  "an update with a limit": [build.updateTable("ticket").set({ n: 1 }).limit(1), "UpdateQueryNode.limit"],
  "an update of two tables": [build.updateTable(["ticket", "team"]).set({ n: 1 }), "UpdateQueryNode.table"],
  "a delete with another table": [build.deleteFrom("ticket").using("team"), "DeleteQueryNode.using"],
  "a delete from two tables": [build.deleteFrom(["ticket", "team"]), "the statement"],
});

/** The same inside a query, in the order of its parts. */
const badQueries = (build: Builder): Record<string, Refused> => ({
  "a delete under another name": [build.deleteFrom("ticket as t"), "FromNode.froms"],
  "a limit that is no value": [some(build).limit((e) => e.fn.countAll<number>()), "LimitNode.limit"],
  "a right join": [some(build).rightJoin("team", "team.id", "ticket.team"), "JoinNode.joinType"],
  "a cross join": [some(build).crossJoin("team"), "JoinNode.joinType"],
  "a schema in front": [build.selectFrom("other.ticket").select("id"), "SchemableIdentifierNode.schema"],
  "a lock": [some(build).forUpdate(), "SelectQueryNode.endModifiers"],
  "distinct on": [some(build).distinctOn("team"), "SelectQueryNode.distinctOn"],
  "a collation in the order": [some(build).orderBy("n", (order) => order.collate("c")), "OrderByItemNode.collation"],
  "a window": [build.selectFrom("ticket").select((e) => e.fn.sum("n").over().as("s")), "AggregateFunctionNode.over"],
  "a filter in a sum": [
    build.selectFrom("ticket").select((e) => e.fn.sum("n").filterWhere("n", ">", 1).as("s")),
    "AggregateFunctionNode.filter",
  ],
  "another function": [
    build.selectFrom("ticket").select((e) => e.fn("lower", ["subject"]).as("s")),
    "FunctionNode.func",
  ],
  "a query as a value": [
    build.selectFrom("ticket").select((e) => e.fn("query_to_xml", [e.val("select 1")]).as("s")),
    "FunctionNode.func",
  ],
  "text in the name of a function": [
    build.selectFrom("ticket").select((e) => e.fn("(select 1 from team), max", ["n"]).as("s")),
    "FunctionNode.func",
  ],
  "text in the name of a sum": [
    build.selectFrom("ticket").select((e) => e.fn.agg("(select 1 from team), sum", ["n"]).as("s")),
    "AggregateFunctionNode.func",
  ],
});

/** Values and texts. */
const badValues = (build: Builder): Record<string, Refused> => ({
  "a case as a statement": [
    build.selectFrom("ticket").select((e) => e.case().when("a", "=", 1).then("x").endCase().as("s")),
    "CaseNode.isStatement",
  ],
  "a path into JSON": [
    build.selectFrom("ticket").select((e) =>
      e
        .ref("data", "->")
        .key("a" as never)
        .as("s"),
    ),
    "AliasNode.node",
  ],
  "a cast": [build.selectFrom("ticket").select((e) => e.cast("n", "text").as("s")), "AliasNode.node"],
  "a tuple": [
    some(build).where((e) => e(e.refTuple("a", "b"), "in", [e.tuple(1, 2)])),
    "BinaryOperationNode.leftOperand",
  ],
  "a comment on MariaDB": [some(build).where((e) => e(e("n", "#", e.ref("a")), "=", 1)), "OperatorNode.operator"],
  "an or without brackets on MariaDB": [
    some(build).where((e) => e(e("n", "||", e.ref("a")), "=", 1)),
    "OperatorNode.operator",
  ],
  between: [some(build).where((e) => e.between("n", 1, 2)), "OperatorNode.operator"],
  "a minus before one side": [build.selectFrom("ticket").select((e) => e.neg("n").as("s")), "OperatorNode.operator"],
  "a condition of nothing": [some(build).where((e) => e.and([])), "BinaryOperationNode.leftOperand"],
  "a number in the text": [build.selectFrom("ticket").select((e) => e.lit(5).as("s")), "AliasNode.node"],
  "a capital in a name": [build.selectFrom("ticket").select("id as Id"), "IdentifierNode.name"],
  "text as a condition": [some(build).where(sql<boolean>`true or true`), "WhereNode.where"],
  "text as a column": [build.selectFrom("ticket").select(sql`(select 1 from team)`.as("s")), "AliasNode.node"],
  "a direction elsewhere": [build.selectFrom("ticket").select(sql`desc`.as("s")), "AliasNode.node"],
  "text as a table": [build.selectFrom(sql<Record<string, unknown>>`ticket`.as("t")).select("t.id"), "AliasNode.node"],
  "text as another name": [
    build.selectFrom("ticket").select((e) => e.ref("id").as(sql`x, (select 1)`)),
    "AliasNode.alias",
  ],
  "text as an operator": [some(build).where("n", sql`= 1 or 1 =`, 1), "BinaryOperationNode.operator"],
  "text in the order": [some(build).orderBy("n", sql`desc, (select 1)`), "RawNode.sqlFragments"],
  "a direction with more behind it": [some(build).orderBy("n", sql`desc${sql`, (select 1)`}`), "RawNode.sqlFragments"],
  "text at the end": [some(build).modifyEnd(sql`or true`), "SelectQueryNode.endModifiers"],
  "text before the columns": [some(build).modifyFront(sql`(select 1), `), "SelectModifierNode.rawModifier"],
  "a text that is written into the statement": [
    build.selectFrom("ticket").select(sql.lit("x").as("s")),
    "AliasNode.node",
  ],
});

test("RFC 16 rule 57: what the builder offers and the list does not is refused, on both servers", () => {
  for (const server of ["postgres", "mariadb"] as const) {
    const build = builders[server];
    for (const [what, [statement, part]] of Object.entries({
      ...badStatements(build),
      ...badQueries(build),
      ...badValues(build),
    })) {
      assert.equal(forbiddenPart(treeOf(statement), server), part, `${server}: ${what}`);
    }
  }
});

test("RFC 16 rule 56: the servers differ, so which one it is has to be said", () => {
  const tree = treeOf(some(builders.postgres));
  // @ts-expect-error There is no default.
  assert.throws(() => forbiddenPart(tree), TypeError);
});
