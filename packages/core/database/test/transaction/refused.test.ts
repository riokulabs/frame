import assert from "node:assert/strict";
import { test } from "node:test";
import { type AggregateFunctionBuilder, type ExpressionBuilder, sql } from "kysely";
import { checkedStatement } from "../../src/transaction/tied.ts";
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
  "the size of what is no column": [
    build.selectFrom("ticket").select((e) => e.fn("octet_length", [e.fn.max("subject")]).as("s")),
    "FunctionNode.arguments",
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

type Tables = Record<string, Record<string, unknown>>;
type Expressions = ExpressionBuilder<Tables, string>;
type Over = Parameters<NonNullable<Parameters<AggregateFunctionBuilder<Tables, string>["over"]>[0]>>[0];
const rowNumber = (e: Expressions) => e.fn.agg<number>("row_number");
const byTeam = (over: Over) => over.partitionBy("team").orderBy("id");
const numbered = (e: Expressions) => rowNumber(e).over(byTeam);

/** `row_number` in another form, as a column of a `select`. */
const badNumbers: Record<string, [column: (e: Expressions) => { as(name: string): unknown }, part: string]> = {
  "nothing it counts over": [rowNumber, "AliasNode.node"],
  "an empty over": [(e) => rowNumber(e).over(), "AggregateFunctionNode.over"],
  "no part": [(e) => rowNumber(e).over((over) => over.orderBy("id")), "AggregateFunctionNode.over"],
  "no order": [(e) => rowNumber(e).over((over) => over.partitionBy("team")), "AggregateFunctionNode.over"],
  "another function": [(e) => e.fn.agg("rank").over(byTeam), "AggregateFunctionNode.func"],
  "a sum over a part": [(e) => e.fn.sum("n").over(byTeam), "AggregateFunctionNode.over"],
  "something between its brackets": [
    (e) => e.fn.agg("row_number", ["n"]).over(byTeam),
    "AggregateFunctionNode.aggregated",
  ],
  distinct: [(e) => rowNumber(e).distinct().over(byTeam), "AggregateFunctionNode.distinct"],
  "a filter": [(e) => rowNumber(e).filterWhere("n", ">", 1).over(byTeam), "AggregateFunctionNode.filter"],
  "an order between its brackets": [(e) => rowNumber(e).orderBy("n").over(byTeam), "AggregateFunctionNode.orderBy"],
  "a value as its part": [
    (e) => rowNumber(e).over((over) => over.partitionBy(e.val(1) as never).orderBy("id")),
    "PartitionByItemNode.partitionBy",
  ],
  "a value as its order": [
    (e) => rowNumber(e).over((over) => over.partitionBy("team").orderBy(e.val(1))),
    "OrderByItemNode.orderBy",
  ],
  "a query as its part": [
    (e) => rowNumber(e).over((over) => over.partitionBy(e.selectFrom("team").select("id") as never).orderBy("id")),
    "AggregateFunctionNode.over",
  ],
  "a query as its order": [
    (e) => rowNumber(e).over((over) => over.partitionBy("team").orderBy(e.selectFrom("team").select("id"))),
    "AggregateFunctionNode.over",
  ],
  "a query in a case": [
    (e) =>
      rowNumber(e).over((over) =>
        over.partitionBy("team").orderBy(
          e
            .case()
            .when(e.exists(e.selectFrom("team").select("id")))
            .then(1)
            .end(),
        ),
      ),
    "AggregateFunctionNode.over",
  ],
  "itself inside a calculation": [(e) => e(numbered(e), "+", 1), "AggregateFunctionNode.func"],
};

test("RFC 16 rule 56: row_number has a part and an order of columns and case, and nothing else", () => {
  for (const server of ["postgres", "mariadb"] as const) {
    for (const [what, [column, part]] of Object.entries(badNumbers)) {
      const statement = builders[server].selectFrom("ticket").select((e) => column(e as Expressions).as("s") as never);
      assert.equal(forbiddenPart(treeOf(statement), server), part, `${server}: ${what}`);
    }
  }
});

test("RFC 16 rule 56: a frame, a named window and other parts by hand are refused", () => {
  const tree = JSON.stringify(treeOf(some(builders.postgres).select((e) => numbered(e as Expressions).as("s"))));
  const forbiddenWith = (from: string, to: string) => {
    assert.ok(tree.includes(from), from);
    return forbiddenPart(JSON.parse(tree.replace(from, to)), "postgres");
  };
  assert.equal(forbiddenWith('"kind":"OverNode"', '"kind":"OverNode"'), undefined);
  assert.equal(forbiddenWith('"kind":"OverNode"', '"kind":"OverNode","frame":"rows 1"'), "OverNode.frame");
  assert.equal(forbiddenWith('"kind":"OverNode"', '"kind":"OverNode","name":"w"'), "OverNode.name");
  assert.equal(forbiddenWith('"row_number"', '"row_number() over (), row_number"'), "AggregateFunctionNode.func");
});

test("RFC 16 rule 56: row_number stands only among the columns of a select", () => {
  for (const server of ["postgres", "mariadb"] as const) {
    const build = builders[server];
    const number = (e: unknown) => numbered(e as Expressions);
    const statements: Record<string, Statement> = {
      where: some(build).where((e) => e(number(e), "=", 1)),
      having: some(build)
        .groupBy("id")
        .having((e) => e(number(e), "=", 1)),
      "order by": some(build).orderBy((e) => number(e)),
      "group by": some(build).groupBy((e) => number(e)),
      on: some(build).innerJoin("team", (join) => join.on((e) => e(number(e), "=", 1))),
      set: build.updateTable("ticket").set((e) => ({ n: number(e) })),
    };
    for (const [place, statement] of Object.entries(statements)) {
      assert.equal(forbiddenPart(treeOf(statement), server), "AggregateFunctionNode.func", `${server}: ${place}`);
    }
  }
});

test("RFC 17 rule 16: the order of row_number has nulls first and nulls last on PostgreSQL alone", () => {
  for (const [server, part] of [
    ["postgres", undefined],
    ["mariadb", "OrderByItemNode.nulls"],
  ] as const) {
    for (const nulls of ["nullsFirst", "nullsLast"] as const) {
      const statement = builders[server].selectFrom("ticket").select((e) =>
        rowNumber(e as Expressions)
          .over((over) => over.partitionBy("team").orderBy("n", (order) => order.desc()[nulls]()))
          .as("s"),
      );
      assert.equal(forbiddenPart(treeOf(statement), server), part, `${server}: ${nulls}`);
    }
  }
});

test("RFC 16 rule 52: with row_number, each table is still tied to the workspace", () => {
  const workspace = "0190d5a0-0000-7000-8000-000000000001";
  for (const server of ["postgres", "mariadb"] as const) {
    const statement = some(builders[server]).select((e) => numbered(e as Expressions).as("s"));
    assert.throws(() => checkedStatement(statement, server, workspace), /The table "ticket" is not tied/);
    const { sql: text } = checkedStatement(statement.where("workspace_id", "=", workspace), server, workspace);
    assert.match(text, /row_number\(\) over\(partition by .team. order by .id.\) as .s./);
  }
});
