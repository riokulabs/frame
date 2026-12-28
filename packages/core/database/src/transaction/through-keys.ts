// On PostgreSQL, the workspace stands as `(select $1)` where a table is asked by a whole key (RFC 16 rule 117). A value that the server
// knows while it plans is looked up among the workspaces that it knows. One that came later counts as empty there, and then any
// index that begins with the workspace looks as good as the key.
import { CastNode, DataTypeNode, type OperationNode } from "kysely";
import type { Key } from "../tables/tables.ts";

export interface Keyed {
  readonly workspaceId: string;
  /** Of a table that nobody knows, the ID is the key. */
  readonly keysOf: (table: string) => readonly Pick<Key, "kind" | "columns">[] | undefined;
}

type Node = Readonly<Record<string, unknown>>;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const inside = (value: unknown, ...names: readonly string[]): unknown =>
  names.reduce<unknown>((one, name) => (isNode(one) ? one[name] : undefined), value);

const workspace = "workspace_id";
const usualKeys: NonNullable<ReturnType<Keyed["keysOf"]>> = [{ kind: "pk", columns: [workspace, "id"] }];
const queries: ReadonlySet<unknown> = new Set(["SelectQueryNode", "UpdateQueryNode", "DeleteQueryNode"]);
/** The places of the values are known by these nodes themselves, so they stay the same ones. */
const withValues: ReadonlySet<unknown> = new Set(["ValueNode", "PrimitiveValueListNode"]);

/** A copy of a statement that was checked. */
export function throughKeys<Tree>(tree: Tree, by: Keyed): Tree {
  return copied(tree, by) as Tree;
}

function copied(part: unknown, by: Keyed): unknown {
  if (Array.isArray(part)) {
    return part.map((one) => copied(one, by));
  }
  if (!isNode(part) || withValues.has(part["kind"])) {
    return part;
  }
  const copy = Object.fromEntries(Object.entries(part).map(([name, one]) => [name, copied(one, by)]));
  return queries.has(copy["kind"]) ? withInner(copy, by) : copy;
}

interface Comparison {
  readonly of: string | undefined;
  readonly column: unknown;
  readonly operator: unknown;
  /** With a value, or with a column of another table. */
  readonly isGiven: boolean;
  readonly right: unknown;
}

function withInner(query: Node, by: Keyed): Node {
  const joins = (query["joins"] ?? []) as readonly Node[];
  const froms = (inside(query, "from", "froms") ?? []) as readonly unknown[];
  const sources = [query["table"] ?? [], ...froms, ...joins.map(({ table }) => table)].flat();
  const tables = new Map(sources.flatMap(tableIn));
  // A column without the name of its table is that of the only source.
  const only = sources.length === 1 ? [...tables.keys()][0] : undefined;
  const compared = [inside(query, "where", "where"), ...joins.map((join) => inside(join, "on", "on"))]
    .flatMap(partsOf)
    .flatMap((part) => comparisonsIn(part, only));
  const isByKey = (name: string | undefined): boolean => {
    const table = name === undefined ? undefined : tables.get(name);
    if (table === undefined) {
      return false;
    }
    const has = (column: string | undefined) => {
      const own = compared.filter((one) => column !== undefined && one.of === name && one.column === column);
      const [from, to] = [">=", "<="].map((end) => own.find(({ operator }) => operator === end));
      // A lock with a version asks for one ID like this.
      const id = inside(from?.right, "value");
      const isOne = id !== undefined && id === inside(to?.right, "value");
      return isOne || own.some(({ operator, isGiven }) => isGiven && (operator === "=" || operator === "in"));
    };
    return (by.keysOf(table) ?? usualKeys).some(
      ({ kind, columns: [first, ...others] }) =>
        first === workspace && (kind === "pk" ? has(others[0]) : kind === "uq" && others.every(has)),
    );
  };
  const inner = (part: unknown): unknown => {
    if (!isNode(part)) {
      return part;
    }
    switch (part["kind"]) {
      case "AndNode":
        return { ...part, left: inner(part["left"]), right: inner(part["right"]) };
      case "ParensNode":
        return { ...part, node: inner(part["node"]) };
      default: {
        const [one] = comparisonsIn(part, only);
        const isWorkspace =
          one?.column === workspace && one.operator === "=" && inside(one.right, "value") === by.workspaceId;
        return isWorkspace && isByKey(one.of) ? { ...part, rightOperand: selected(one.right) } : part;
      }
    }
  };
  const { where } = query;
  return {
    ...query,
    ...(isNode(where) && { where: { ...where, where: inner(where["where"]) } }),
    ...(joins.length > 0 && {
      joins: joins.map((join) =>
        isNode(join["on"]) ? { ...join, on: { ...join["on"], on: inner(join["on"]["on"]) } } : join,
      ),
    }),
  };
}

/** The name in the statement, and that of the table. Nothing for an inner query. */
function tableIn(source: unknown): [name: string, table: string][] {
  const isAlias = inside(source, "kind") === "AliasNode";
  const table = inside(isAlias ? inside(source, "node") : source, "table", "identifier", "name");
  const name = isAlias ? inside(source, "alias", "name") : table;
  return typeof table === "string" && typeof name === "string" ? [[name, table]] : [];
}

/** What all has to be so. */
function partsOf(condition: unknown): readonly unknown[] {
  switch (inside(condition, "kind")) {
    case "AndNode":
      return [...partsOf(inside(condition, "left")), ...partsOf(inside(condition, "right"))];
    case "ParensNode":
      return partsOf(inside(condition, "node"));
    default:
      return [condition];
  }
}

const compares: ReadonlySet<unknown> = new Set(["=", "in", ">=", "<="]);
const given: ReadonlySet<unknown> = new Set([...withValues, "ValueListNode", "ReferenceNode"]);

/** A column of another table counts for both. */
function comparisonsIn(part: unknown, only: string | undefined): readonly Comparison[] {
  const operator = inside(part, "operator", "operator");
  if (inside(part, "kind") !== "BinaryOperationNode" || !compares.has(operator)) {
    return [];
  }
  const [left, right] = [inside(part, "leftOperand"), inside(part, "rightOperand")];
  const columnIn = (side: unknown) => ({
    of: (inside(side, "table", "table", "identifier", "name") as string | undefined) ?? only,
    column: inside(side, "column", "column", "name"),
  });
  const isGiven = given.has(inside(right, "kind"));
  if (inside(left, "kind") !== "ReferenceNode") {
    return [];
  }
  const own = columnIn(left);
  if (inside(right, "kind") !== "ReferenceNode") {
    return [{ ...own, operator, isGiven, right }];
  }
  const other = columnIn(right);
  return own.of === other.of
    ? []
    : [
        { ...own, operator, isGiven, right },
        { ...other, operator, isGiven, right: left },
      ];
}

/** Kysely has no name for a selection without a column. */
const selected = (value: unknown): Node => {
  const selection = CastNode.create(value as OperationNode, DataTypeNode.create("uuid"));
  return { kind: "SelectQueryNode", selections: [{ kind: "SelectionNode", selection }] };
};
