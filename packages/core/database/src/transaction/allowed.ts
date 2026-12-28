// The parts of which a statement may consist (RFC 16 rules 56, 57, 62 to 64 and 66). What is not named here is refused, also what a
// later version of Kysely brings.
import type { ArithmeticOperator, ComparisonOperator, JoinType, OperationNode, SetOperator } from "kysely";
import type { Engine } from "../connect/connect.ts";

/** What may stand in one part of a node. */
type Part =
  /** Nodes of these kinds. The name of the kind leads to the name of its shape. */
  | { readonly shapes: ReadonlyMap<string, string>; readonly isList: boolean }
  /** Something that is no node, such as a text that goes into the statement as it is. */
  | { fits(value: unknown): boolean };
type Shape = Readonly<Record<string, Part>>;

const byKind = (names: readonly string[]) => new Map(names.map((name) => [name.replace(/ .*/, ""), name]));
const node = (...names: string[]): Part => ({ shapes: byKind(names), isList: false });
const nodes = (...names: string[]): Part => ({ shapes: byKind(names), isList: true });
const oneOf = <Text extends string>(...texts: Text[]): Part => ({
  fits: (value) => (texts as unknown[]).includes(value),
});
/** Rule 64: a server may cut a longer name, or not tell capitals apart. */
const aName: Part = { fits: (value) => typeof value === "string" && /^[a-z][a-z0-9_-]{0,62}$/.test(value) };
const aList: Part = { fits: Array.isArray };
/** A text that goes into the statement as it is. */
const aText = (pattern: RegExp): Shape => ({
  sqlFragments: {
    fits: (texts) =>
      Array.isArray(texts) && texts.length === 1 && typeof texts[0] === "string" && pattern.test(texts[0]),
  },
  parameters: { fits: (list) => Array.isArray(list) && list.length === 0 },
});
const anything: Part = { fits: () => true };

const values = [
  ...["ReferenceNode", "ValueNode", "ValueListNode", "PrimitiveValueListNode", "ParensNode", "BinaryOperationNode"],
  ...["UnaryOperationNode", "FunctionNode", "AggregateFunctionNode", "CaseNode", "SelectQueryNode"],
  "CastNode",
];
// Rule 63: Kysely writes "and" and "or" as they stand in the tree, so without brackets the text could mean something
// else. The whole of a condition, or what stands beside another "and":
const condition = node(...values, "AndNode");
const value = node(...values);
/** What a `select` gives under a name. Only there, `row_number` may stand. */
const column = node(...values.filter((name) => name !== "AggregateFunctionNode"), "AggregateFunctionNode of a column");
/** The values of one column in their order, as JSON: the roles of a member beside a list (RFC 81 rule 10). */
const listOfColumn = (func: string): Shape => ({
  ...{ func: oneOf(func), aggregated: nodes("ReferenceNode of a column") },
  orderBy: node("OrderByNode of a part"),
});
const inPart = node("ReferenceNode of a column", "CaseNode");
const sources = ["TableNode", "AliasNode of a source"];
const functions = oneOf("count", "sum", "avg", "min", "max", "coalesce");

/**
 * Rule 62. The builder has more, and some of them take the tie to the workspace away: on MariaDB "#" begins a comment and
 * "||" is an "or" without brackets, and "between" can take the next "and" as its own.
 */
const operators: (ComparisonOperator | ArithmeticOperator)[] = [
  ...(["=", "<>", "!=", "<", "<=", ">", ">=", "is", "is not", "in", "not in", "like", "not like"] as const),
  ...(["+", "-", "*"] as const),
];
const joins: JoinType[] = ["InnerJoin", "LeftJoin"];
const combinations: SetOperator[] = ["union", "intersect", "except"];

/** What both servers take. A name with words behind the kind is for one place only. */
const shapes = {
  SelectQueryNode: {
    ...{ frontModifiers: nodes("SelectModifierNode"), selections: nodes("SelectionNode") },
    ...{ from: node("FromNode"), joins: nodes("JoinNode"), where: node("WhereNode") },
    ...{ groupBy: node("GroupByNode"), having: node("HavingNode"), setOperations: nodes("SetOperationNode") },
    ...{ orderBy: node("OrderByNode"), limit: node("LimitNode"), offset: node("OffsetNode") },
  },
  InsertQueryNode: { into: node("TableNode"), columns: nodes("ColumnNode"), values: node("ValuesNode") },
  UpdateQueryNode: { table: node("TableNode"), updates: nodes("ColumnUpdateNode"), where: node("WhereNode") },
  DeleteQueryNode: { from: node("FromNode of a delete"), where: node("WhereNode") },

  SelectModifierNode: { modifier: oneOf("Distinct") },
  SelectionNode: { selection: node(...values, "AliasNode", "SelectAllNode") },
  "SelectionNode of all": { selection: node("SelectAllNode", "ReferenceNode") },
  AliasNode: { node: column, alias: node("IdentifierNode") },
  FromNode: { froms: nodes(...sources) },
  "FromNode of a delete": { froms: nodes("TableNode") },
  "AliasNode of a source": { node: node("TableNode", "SelectQueryNode"), alias: node("IdentifierNode") },
  JoinNode: { joinType: oneOf(...joins), table: node(...sources), on: node("OnNode") },
  OnNode: { on: condition },
  WhereNode: { where: condition },
  HavingNode: { having: condition },
  GroupByNode: { items: nodes("GroupByItemNode") },
  GroupByItemNode: { groupBy: value },
  OrderByNode: { items: nodes("OrderByItemNode") },
  OrderByItemNode: { orderBy: value, direction: node("RawNode of a direction") },
  "RawNode of a direction": aText(/^(?:asc|desc)$/),
  LimitNode: { limit: node("ValueNode") },
  OffsetNode: { offset: node("ValueNode") },
  SetOperationNode: {
    ...{ operator: oneOf(...combinations), all: anything },
    expression: node("SelectQueryNode", "ParensNode"),
  },
  ValuesNode: { values: nodes("PrimitiveValueListNode", "ValueListNode") },
  ColumnUpdateNode: { column: node("ColumnNode", "ReferenceNode"), value },

  TableNode: { table: node("SchemableIdentifierNode") },
  // Without its part `schema`: a caller names no database.
  SchemableIdentifierNode: { identifier: node("IdentifierNode") },
  IdentifierNode: { name: aName },
  ReferenceNode: { table: node("TableNode"), column: node("ColumnNode", "SelectAllNode") },
  ColumnNode: { column: node("IdentifierNode") },
  SelectAllNode: {},

  ValueNode: { value: anything, immediate: anything },
  ValueListNode: { values: nodes(...values) },
  PrimitiveValueListNode: { values: aList },
  ParensNode: { node: node(...values, "AndNode", "OrNode") },
  AndNode: { left: condition, right: condition },
  OrNode: { left: node(...values, "OrNode"), right: node(...values, "OrNode") },
  BinaryOperationNode: { leftOperand: value, operator: node("OperatorNode"), rightOperand: value },
  UnaryOperationNode: { operator: node("OperatorNode of one side"), operand: value },
  OperatorNode: { operator: oneOf(...operators) },
  "OperatorNode of one side": { operator: oneOf("not", "exists", "not exists") },
  FunctionNode: { func: functions, arguments: nodes(...values) },
  // RFC 27: how large a text is, before it is fetched. Only of a column that the statement could give as well.
  "FunctionNode of a size": { func: oneOf("octet_length"), arguments: nodes("ReferenceNode of a column") },
  AggregateFunctionNode: { func: functions, aggregated: nodes(...values, "SelectionNode of all") },
  // RFC 27: over a part and an order, which name only columns and `case`.
  "AggregateFunctionNode of row_number": {
    ...{ func: oneOf("row_number"), aggregated: { fits: (list) => Array.isArray(list) && list.length === 0 } },
    over: node("OverNode"),
  },
  OverNode: { partitionBy: node("PartitionByNode"), orderBy: node("OrderByNode of a part") },
  PartitionByNode: { items: nodes("PartitionByItemNode") },
  PartitionByItemNode: { partitionBy: inPart },
  "OrderByNode of a part": { items: nodes("OrderByItemNode of a part") },
  "OrderByItemNode of a part": { orderBy: inPart, direction: node("RawNode of a direction") },
  "ReferenceNode of a column": { table: node("TableNode"), column: node("ColumnNode") },
  // As a statement, its text ends in another way.
  CaseNode: { value, when: nodes("WhenNode"), else: value, isStatement: { fits: (content) => content === false } },
  WhenNode: { condition: value, result: value },
} satisfies Readonly<Record<string, Shape>>;
const nulls = oneOf("first", "last");
const shapesOf: Readonly<Record<Engine, Readonly<Record<string, Shape>>>> = {
  postgres: {
    ...shapes,
    "AggregateFunctionNode of a list": listOfColumn("json_agg"),
    // The server knows how large JSON is only once it is a text.
    "FunctionNode of a size": {
      ...shapes["FunctionNode of a size"],
      arguments: nodes("ReferenceNode of a column", "CastNode of a column"),
    },
    "CastNode of a column": { expression: node("ReferenceNode of a column"), dataType: node("DataTypeNode") },
    DataTypeNode: { dataType: oneOf("text") },
    OrderByItemNode: { ...shapes.OrderByItemNode, nulls },
    "OrderByItemNode of a part": { ...shapes["OrderByItemNode of a part"], nulls },
  },
  mariadb: {
    ...shapes,
    "AggregateFunctionNode of a list": listOfColumn("json_arrayagg"),
    // RFC 21 rule 29: only for a value, and only to the two types that `stored` writes.
    CastNode: { expression: node("ValueNode"), dataType: node("RawNode of a type") },
    "RawNode of a type": aText(/^(?:signed|decimal\(38, (?:[12]?\d|3[0-8])\))$/),
  },
};
/** Every kind of node that may stand in a statement, and every name of a part. */
export const wordsOfNodes: readonly string[] = [
  ...new Set(
    [shapesOf.postgres, shapesOf.mariadb]
      .flatMap(Object.entries<Shape>)
      .flatMap(([name, shape]) => [name.replace(/ .*/, ""), ...Object.keys(shape)]),
  ),
  ...["kind", "nulls"],
];
const statements = byKind(["SelectQueryNode", "InsertQueryNode", "UpdateQueryNode", "DeleteQueryNode"]);

/**
 * Names the first part of a statement that is not allowed on this server, such as "InsertQueryNode.returning", or
 * nothing. It never shows a text of the statement. The nodes have to be those from which the text is made.
 */
export const forbiddenPart = (statement: OperationNode, engine: Engine): string | undefined =>
  forbiddenIn(statement, statements, "the statement", engine);

function forbiddenIn(
  found: unknown,
  allowed: ReadonlyMap<string, string>,
  place: string,
  engine: Engine,
): string | undefined {
  if (typeof found !== "object" || found === null) {
    return place;
  }
  const entries = found as Readonly<Record<string, unknown>>;
  // A list with the name of a kind in it is no kind, though Kysely takes it for one.
  const given = typeof entries.kind === "string" ? allowed.get(entries.kind) : undefined;
  const name = given === undefined ? undefined : shapeNameOf(given, entries.func);
  const shape = name === undefined ? undefined : shapesOf[engine][name];
  if (shape === undefined || !holdsTogether(entries)) {
    return place;
  }
  // Also what a node inherits, because Kysely reads that too.
  for (const key in entries) {
    const content = entries[key];
    if (key === "kind" || content === undefined) {
      continue;
    }
    const at = `${entries.kind}.${/^\w{1,40}$/.test(key) ? key : "?"}`;
    const part = Object.hasOwn(shape, key) ? shape[key] : undefined;
    const problem = part === undefined ? at : forbiddenContent(content, part, at, engine);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}

/** These functions have a shape of their own. */
const ofColumn: Readonly<Record<string, string>> = {
  row_number: " of row_number",
  json_agg: " of a list",
  json_arrayagg: " of a list",
};
function shapeNameOf(given: string, func: unknown): string {
  if (given === "AggregateFunctionNode of a column") {
    return `AggregateFunctionNode${typeof func === "string" && Object.hasOwn(ofColumn, func) ? ofColumn[func] : ""}`;
  }
  return given === "FunctionNode" && func === "octet_length" ? "FunctionNode of a size" : given;
}

function forbiddenContent(content: unknown, part: Part, at: string, engine: Engine): string | undefined {
  if ("fits" in part) {
    return part.fits(content) ? undefined : at;
  }
  if (!part.isList) {
    return forbiddenIn(content, part.shapes, at, engine);
  }
  if (!Array.isArray(content)) {
    return at;
  }
  for (const entry of content) {
    const problem = forbiddenIn(entry, part.shapes, at, engine);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}

/** What two parts of one node have to be together. */
function holdsTogether(entries: Readonly<Record<string, unknown>>): boolean {
  switch (entries.kind) {
    case "ValueNode":
      // An immediate value goes into the text of the statement (rule 66).
      return !entries.immediate || entries.value === null || typeof entries.value === "boolean";
    case "CastNode":
      return entries.expression !== undefined && entries.dataType !== undefined;
    case "DeleteQueryNode":
      return (entries.from as { froms?: { length?: unknown } } | undefined)?.froms?.length === 1;
    case "AggregateFunctionNode":
      return entries.func !== "row_number" || entries.over !== undefined;
    case "OverNode":
      return hasItems(entries.partitionBy) && hasItems(entries.orderBy) && !hasQuery(entries);
    default:
      return true;
  }
}

const hasItems = (list: unknown): boolean =>
  ((list as { items?: { length?: number } } | undefined)?.items?.length ?? 0) > 0;

/** Whether a query stands somewhere in this part, such as in a `case`. */
function hasQuery(content: unknown): boolean {
  if (typeof content !== "object" || content === null) {
    return false;
  }
  const { kind } = content as { kind?: unknown };
  return kind === "SelectQueryNode" || (kind !== "ValueNode" && Object.values(content).some(hasQuery));
}
