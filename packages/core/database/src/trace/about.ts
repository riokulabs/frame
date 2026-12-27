// What a statement is about, for a trace: its kind and its collection, and never its text or a value. It is taken from the
// question before that is SQL.
import type { NewPart } from "./trace.ts";

type Node = Readonly<Record<string, unknown>>;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null;
const nodeIn = (node: Node, name: string): Node => {
  const inner = Array.isArray(node[name]) ? node[name][0] : node[name];
  return isNode(inner) ? inner : {};
};

/** The first table that it names. One behind a name, or in an inner question, counts as well. */
function tableIn(node: Node): string | undefined {
  switch (node["kind"]) {
    case "TableNode": {
      const { name } = nodeIn(nodeIn(node, "table"), "identifier");
      return typeof name === "string" ? name : undefined;
    }
    case "SelectQueryNode":
    case "DeleteQueryNode":
      return tableIn(nodeIn(nodeIn(node, "from"), "froms"));
    case "InsertQueryNode":
      return tableIn(nodeIn(node, "into"));
    case "UpdateQueryNode":
      return tableIn(nodeIn(node, "table"));
    case "AliasNode":
    case "ParensNode":
      return tableIn(nodeIn(node, "node"));
    default:
      return undefined;
  }
}

function operationOf(node: Node): string {
  if (node["kind"] !== "SelectQueryNode") {
    return "write";
  }
  const selected = nodeIn(nodeIn(node, "selections"), "selection");
  const { kind, func } = selected["kind"] === "AliasNode" ? nodeIn(selected, "node") : selected;
  return kind === "AggregateFunctionNode" && (func === "count" || func === "sum") ? func : "read";
}

/** `collectionOf` has the tables of the app. Any other is one of the framework. */
export function aboutQuery(tree: unknown, collectionOf: (table: string) => string | undefined): NewPart {
  const node = isNode(tree) ? tree : {};
  const collection = collectionOf(tableIn(node) ?? "") ?? "framework";
  const operation = operationOf(node);
  return {
    kind: "statement",
    name: `${operation} ${collection}`,
    values: { "db.collection.name": collection, "db.operation.name": operation },
  };
}
