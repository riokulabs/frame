import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArithmeticOperator, ComparisonOperator, OperationNode, OperationNodeKind } from "kysely";
import { forbiddenPart } from "../../src/transaction/transaction.ts";
import { builders, good, treeOf } from "../support/statements.ts";

const isNode = (value: unknown): value is OperationNode & Record<string, unknown> =>
  typeof value === "object" && value !== null && "kind" in value;
/** Each node of a tree, with a function that gives the tree with another node in its place. */
function* nodesOf(
  value: unknown,
  put: (other: unknown) => unknown = (other) => other,
): Generator<{ node: OperationNode & Record<string, unknown>; replacedBy: (other: unknown) => unknown }> {
  if (isNode(value)) {
    yield { node: value, replacedBy: put };
  }
  if (typeof value === "object" && value !== null && !(value instanceof Date)) {
    for (const [key, inner] of Object.entries(value)) {
      const around = (other: unknown) =>
        put(Array.isArray(value) ? value.with(Number(key), other) : { ...value, [key]: other });
      yield* nodesOf(inner, around);
    }
  }
}
const forbiddenIn = (tree: unknown) => forbiddenPart(tree as OperationNode, "postgres");

/** Every part that a statement may have. Each stands in a statement of `good`. */
const parts = [
  "AggregateFunctionNode.aggregated AggregateFunctionNode.func AggregateFunctionNode.over AliasNode.alias AliasNode.node AndNode.left AndNode.right",
  "BinaryOperationNode.leftOperand BinaryOperationNode.operator BinaryOperationNode.rightOperand CaseNode.else CaseNode.isStatement",
  "CaseNode.value CaseNode.when ColumnNode.column ColumnUpdateNode.column ColumnUpdateNode.value DeleteQueryNode.from",
  "DeleteQueryNode.where FromNode.froms FunctionNode.arguments FunctionNode.func GroupByItemNode.groupBy",
  "GroupByNode.items HavingNode.having IdentifierNode.name InsertQueryNode.columns InsertQueryNode.into",
  "InsertQueryNode.values JoinNode.joinType JoinNode.on JoinNode.table LimitNode.limit OffsetNode.offset OnNode.on",
  "OperatorNode.operator OrNode.left OrNode.right OrderByItemNode.direction OrderByItemNode.orderBy OrderByNode.items",
  "OverNode.orderBy OverNode.partitionBy PartitionByItemNode.partitionBy PartitionByNode.items",
  "ParensNode.node PrimitiveValueListNode.values RawNode.parameters RawNode.sqlFragments ReferenceNode.column",
  "ReferenceNode.table SchemableIdentifierNode.identifier SelectModifierNode.modifier SelectQueryNode.from",
  "SelectQueryNode.frontModifiers SelectQueryNode.groupBy SelectQueryNode.having SelectQueryNode.joins",
  "SelectQueryNode.limit SelectQueryNode.offset SelectQueryNode.orderBy SelectQueryNode.selections",
  "SelectQueryNode.setOperations SelectQueryNode.where SelectionNode.selection SetOperationNode.all",
  "SetOperationNode.expression SetOperationNode.operator TableNode.table UnaryOperationNode.operand",
  "UnaryOperationNode.operator UpdateQueryNode.table UpdateQueryNode.updates UpdateQueryNode.where ValueListNode.values",
  "ValueNode.immediate ValueNode.value ValuesNode.values WhenNode.condition WhenNode.result WhereNode.where",
].flatMap((line) => line.split(" "));

test("RFC 16 rule 56: each allowed part stands in a statement that passes, on both servers", () => {
  for (const server of ["postgres", "mariadb"] as const) {
    const build = builders[server];
    const seen = new Set<string>();
    for (const [what, statement] of Object.entries(good(build))) {
      const tree = treeOf(statement);
      assert.equal(forbiddenPart(tree, server), undefined, `${server}: ${what}`);
      for (const { node } of nodesOf(tree)) {
        for (const [part, content] of Object.entries(node)) {
          if (part !== "kind" && content !== undefined) {
            seen.add(`${node.kind}.${part}`);
          }
        }
      }
    }
    assert.deepEqual([...seen].sort(), parts.toSorted(), server);
  }
});

test("RFC 16 rule 56: a new kind of node, and a new part of a known one, are refused wherever they stand", () => {
  let count = 0;
  for (const statement of Object.values(good(builders.postgres))) {
    for (const { node, replacedBy } of nodesOf(treeOf(statement))) {
      count += 1;
      assert.equal(forbiddenIn(replacedBy({ ...node, later: false })), `${node.kind}.later`);
      assert.notEqual(forbiddenIn(replacedBy({ ...node, kind: "LaterNode" })), undefined, node.kind);
      assert.notEqual(
        forbiddenIn(replacedBy(Object.create({ later: 1 }, Object.getOwnPropertyDescriptors(node)))),
        undefined,
      );
      assert.notEqual(forbiddenIn(replacedBy("text")), undefined, node.kind);
    }
  }
  assert.ok(count > 200, `${count}`);
});

// The compiler asks for each kind that the installed Kysely has.
const kinds: Record<OperationNodeKind, boolean> = {
  ...{ AggregateFunctionNode: true, AliasNode: true, AndNode: true, BinaryOperationNode: true, CaseNode: true },
  ...{ ColumnNode: true, ColumnUpdateNode: true, DeleteQueryNode: true, FromNode: true, FunctionNode: true },
  ...{ GroupByItemNode: true, GroupByNode: true, HavingNode: true, IdentifierNode: true, InsertQueryNode: true },
  ...{ JoinNode: true, LimitNode: true, OffsetNode: true, OnNode: true, OperatorNode: true, OrNode: true },
  ...{ OrderByItemNode: true, OrderByNode: true, OverNode: true, ParensNode: true, PartitionByItemNode: true },
  ...{ PartitionByNode: true, PrimitiveValueListNode: true, RawNode: true, ReferenceNode: true },
  ...{ SchemableIdentifierNode: true, SelectAllNode: true, SelectModifierNode: true, SelectQueryNode: true },
  ...{ SelectionNode: true, SetOperationNode: true, TableNode: true, UnaryOperationNode: true, UpdateQueryNode: true },
  ...{ ValueListNode: true, ValueNode: true, ValuesNode: true, WhenNode: true, WhereNode: true },

  ...{ AddColumnNode: false, AddConstraintNode: false, AddIndexNode: false, AddValueNode: false },
  ...{ AlterColumnNode: false, AlterTableNode: false, AlterTypeNode: false, CastNode: false },
  ...{ CheckConstraintNode: false, CollateNode: false, ColumnDefinitionNode: false },
  ...{ CommonTableExpressionNameNode: false, CommonTableExpressionNode: false, CreateIndexNode: false },
  ...{ CreateSchemaNode: false, CreateTableNode: false, CreateTypeNode: false, CreateViewNode: false },
  ...{ DataTypeNode: false, DefaultInsertValueNode: false, DefaultValueNode: false, DropColumnNode: false },
  ...{ DropConstraintNode: false, DropIndexNode: false, DropSchemaNode: false, DropTableNode: false },
  ...{ DropTypeNode: false, DropViewNode: false, ExplainNode: false, FetchNode: false },
  ...{ ForeignKeyConstraintNode: false, GeneratedNode: false, JSONOperatorChainNode: false, JSONPathLegNode: false },
  ...{ JSONPathNode: false, JSONReferenceNode: false, ListNode: false, MatchedNode: false, MergeQueryNode: false },
  ...{ ModifyColumnNode: false, OnConflictNode: false, OnDuplicateKeyNode: false, OrActionNode: false },
  ...{ OutputNode: false, PrimaryKeyConstraintNode: false, ReferencesNode: false, RefreshMaterializedViewNode: false },
  ...{ RenameColumnNode: false, RenameConstraintNode: false, RenameValueNode: false, ReturningNode: false },
  ...{ TopNode: false, TupleNode: false, UniqueConstraintNode: false, UsingNode: false, WithNode: false },
};

test("RFC 16 rule 57: a kind that is not on the list is refused in every place", () => {
  const allowed = new Set(parts.map((part) => part.replace(/\..*/, "")));
  // It has no parts.
  allowed.add("SelectAllNode");
  assert.deepEqual(new Set(Object.keys(kinds).filter((kind) => kinds[kind as OperationNodeKind])), allowed);
  const refused = Object.keys(kinds).filter((kind) => !kinds[kind as OperationNodeKind]);
  const statements = Object.values(good(builders.postgres));
  for (const { replacedBy } of statements.flatMap((statement) => [...nodesOf(treeOf(statement))])) {
    for (const kind of refused) {
      assert.notEqual(forbiddenIn(replacedBy({ kind })), undefined, kind);
    }
  }
});

test("RFC 16 rule 62: the operators that are allowed, and no other of the builder", () => {
  const isAllowed: Record<ComparisonOperator | ArithmeticOperator | "||", boolean> = {
    ...{ "=": true, "<>": true, "!=": true, "<": true, "<=": true, ">": true, ">=": true, is: true, "is not": true },
    ...{ in: true, "not in": true, like: true, "not like": true, "+": true, "-": true, "*": true },
    ...{ "==": false, "<=>": false, "!<": false, "!>": false, ilike: false, "not ilike": false, match: false },
    ...{ regexp: false, "~": false, "~*": false, "!~": false, "!~*": false, "is distinct from": false },
    ...{ "is not distinct from": false, "@>": false, "<@": false, "^@": false, "&&": false, "@@": false, "@@@": false },
    ...{ "!!": false, "<->": false, "/": false, "%": false, "^": false, "&": false, "|": false, "<<": false },
    ...{ ">>": false, "#": false, "||": false, "?": false, "?&": false, "?|": false },
  };
  const tree = treeOf(
    builders.mariadb
      .selectFrom("ticket")
      .select("id")
      .where("a", "=", 1)
      .where((e) => e.not(e("b", "=", 1))),
  );
  const using = (operator: unknown, kind = "BinaryOperationNode") => {
    const place = [...nodesOf(tree)].find(({ node }) => node.kind === kind) ?? assert.fail();
    return forbiddenIn(place.replacedBy({ ...place.node, operator: { kind: "OperatorNode", operator } }));
  };
  for (const [operator, passes] of Object.entries(isAllowed)) {
    assert.equal(using(operator), passes ? undefined : "OperatorNode.operator", operator);
  }
  for (const operator of ["= 1 or 1 =", "between", "->", "->>", "exists", "not", "OR", "", ["="]]) {
    assert.equal(using(operator), "OperatorNode.operator", `${operator}`);
  }
  for (const operator of ["not", "exists", "not exists"]) {
    assert.equal(using(operator, "UnaryOperationNode"), undefined, operator);
  }
  for (const operator of ["-", "=", "not a or"]) {
    assert.equal(using(operator, "UnaryOperationNode"), "OperatorNode.operator", operator);
  }
});

const where = treeOf(builders.postgres.selectFrom("ticket").select("id").where("a", "=", 1).where("b", "=", 2));
/** What is forbidden when the first node of a kind is another one. */
const swap = (kind: string, change: (node: Record<string, unknown>) => unknown, tree = where) => {
  const place = [...nodesOf(tree)].find(({ node }) => node.kind === kind) ?? assert.fail();
  return forbiddenIn(place.replacedBy(change(place.node)));
};

test("RFC 16 rule 63: a tree by hand has no and or or without its brackets", () => {
  const either = (node: Record<string, unknown>) => ({ kind: "OrNode", left: node.left, right: node.right });
  const inBrackets = (node: unknown) => ({ kind: "ParensNode", node });
  assert.equal(swap("AndNode", either), "WhereNode.where");
  assert.equal(
    swap("AndNode", (node) => ({ ...node, left: either(node) })),
    "AndNode.left",
  );
  assert.equal(
    swap("AndNode", (node) => ({ ...node, right: either(node) })),
    "AndNode.right",
  );
  assert.equal(
    swap("AndNode", (node) => inBrackets({ ...either(node), left: node })),
    "OrNode.left",
  );
  assert.equal(
    swap("AndNode", (node) => inBrackets({ ...either(node), right: node })),
    "OrNode.right",
  );
  assert.equal(
    swap("AndNode", (node) => inBrackets({ ...either(node), left: inBrackets(node) })),
    undefined,
  );
  assert.equal(
    swap("AndNode", (node) => ({ ...node, left: node })),
    undefined,
  );
  const both = (node: Record<string, unknown>) => ({
    ...node,
    rightOperand: { kind: "AndNode", left: node, right: node },
  });
  assert.equal(swap("BinaryOperationNode", both), "BinaryOperationNode.rightOperand");
  const joined = builders.postgres.selectFrom("ticket").innerJoin("team", "team.id", "ticket.team").select("ticket.id");
  const tree = treeOf(joined.groupBy("ticket.id").having("ticket.n", "=", 1));
  for (const [kind, part] of Object.entries({ OnNode: "on", HavingNode: "having" })) {
    const or = (node: Record<string, unknown>) => ({
      kind,
      [part]: { kind: "OrNode", left: node[part], right: node[part] },
    });
    assert.equal(swap(kind, or, tree), `${kind}.${part}`);
  }
});

test("RFC 16 rule 64: a name has small letters, digits, underscores and hyphens, and at most 63 characters", () => {
  const named = (name: unknown) => swap("IdentifierNode", () => ({ kind: "IdentifierNode", name }));
  for (const name of ["a", "csat__survey", "mail-a_2", "a".repeat(63)]) {
    assert.equal(named(name), undefined, name);
  }
  const wrong = ["", "A", "teamId", "2a", "_a", "a b", 'a"', "a`", "a.b", "a\n", "a\u0000", "\u00e4", "a".repeat(64)];
  for (const name of [...wrong, ["a"], { replace: () => "x" }]) {
    assert.notEqual(named(name), undefined, JSON.stringify(name));
  }
});

test("RFC 16 rule 66: only null, true and false stand in the text", () => {
  const immediate = (value: unknown) => swap("ValueNode", () => ({ kind: "ValueNode", value, immediate: true }));
  for (const value of ["x", "\\", 0, -1.5, Number.NaN, 1n, new Date(0), { toString: () => "x" }, undefined]) {
    assert.equal(immediate(value), "BinaryOperationNode.rightOperand", `${value}`);
  }
  for (const value of [null, true, false]) {
    assert.equal(immediate(value), undefined, `${value}`);
  }
});

test("RFC 16 rule 57: what only looks like a node is refused, and no text of it is shown", () => {
  // Kysely takes a list with one name for this name.
  assert.equal(
    swap("BinaryOperationNode", (node) => ({ ...node, kind: ["BinaryOperationNode"] })),
    "AndNode.left",
  );
  assert.equal(
    swap("SelectQueryNode", (node) => ({ ...node, kind: ["SelectQueryNode"] })),
    "the statement",
  );
  assert.equal(
    swap("SelectQueryNode", (node) => ({ ...node, selections: { 0: "x", length: 1 } })),
    "SelectQueryNode.selections",
  );
  assert.equal(
    swap("SelectQueryNode", (node) => ({ ...node, "secret text": 1 })),
    "SelectQueryNode.?",
  );
  assert.equal(
    swap("SelectQueryNode", (node) => ({ ...node, constructor: 1 })),
    "SelectQueryNode.constructor",
  );
  const insert = treeOf(builders.postgres.insertInto("ticket").values({ id: "1" }));
  assert.equal(
    swap("PrimitiveValueListNode", () => where, insert),
    "ValuesNode.values",
  );
  const sorted = treeOf(builders.postgres.selectFrom("ticket").select("id").orderBy("id", "desc"));
  assert.equal(
    swap("RawNode", (node) => ({ ...node, parameters: [where] }), sorted),
    "RawNode.parameters",
  );
});

test("RFC 16 rule 56: nulls first and nulls last stand in an order on PostgreSQL, and are refused on MariaDB", () => {
  for (const server of ["postgres", "mariadb"] as const) {
    const build = builders[server];
    const tickets = build.selectFrom("ticket").select("id");
    const sorted = {
      "asc nulls first": tickets.orderBy("n", (order) => order.asc().nullsFirst()),
      "asc nulls last": tickets.orderBy("n", (order) => order.asc().nullsLast()),
      "desc nulls first": tickets.orderBy("n", (order) => order.desc().nullsFirst()),
      "desc nulls last": tickets.orderBy("n", (order) => order.desc().nullsLast()),
      "nulls first": tickets.orderBy("n", (order) => order.nullsFirst()),
      "nulls last": tickets.orderBy("n", (order) => order.nullsLast()),
    };
    const refused = server === "postgres" ? undefined : "OrderByItemNode.nulls";
    for (const [words, statement] of Object.entries(sorted)) {
      assert.ok(statement.compile().sql.endsWith(` ${words}`), words);
      assert.equal(forbiddenPart(treeOf(statement), server), refused, `${server}: ${words}`);
      const around = build.selectFrom("team").select("id").where("id", "in", statement);
      assert.equal(forbiddenPart(treeOf(around), server), refused, `${server}: ${words} in an inner query`);
    }
  }
});

test("RFC 16 rule 56: on PostgreSQL, nulls is the word first or last and nothing else", () => {
  const sorted = treeOf(builders.postgres.selectFrom("ticket").select("id").orderBy("n"));
  const nulls = (content: unknown) => swap("OrderByItemNode", (node) => ({ ...node, nulls: content }), sorted);
  assert.equal(nulls("first"), undefined);
  for (const content of ["FIRST", "first, (select 1)", "", null, true, ["first"], { toString: () => "first" }, where]) {
    assert.equal(nulls(content), "OrderByItemNode.nulls", JSON.stringify(content));
  }
});
