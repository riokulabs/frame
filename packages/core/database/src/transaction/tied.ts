// Every table of a statement is tied to one workspace, or the statement never reaches the server (RFC 16 rules 52 to
// 55, 60, 61, 65 and 67).
import type {
  Compilable,
  DeleteQueryNode,
  InsertQueryNode,
  JoinNode,
  OperationNode,
  OperationNodeSource,
  RootOperationNode,
  SelectQueryNode,
  UpdateQueryNode,
} from "kysely";
import type { Engine } from "../connect/connect.ts";
import { forbiddenPart } from "./allowed.ts";
import { plain } from "./plain.ts";
import { toSql } from "./to-sql.ts";

/** What a query reads from, under one name. */
interface Source {
  /** Its `workspace_id` is that of the call, in every row that counts. */
  isTied: boolean;
  /** An inner query gives the right column or not. A condition outside does not change that. */
  readonly isTable: boolean;
}
interface Scope {
  readonly workspaceId: string;
  readonly sources: Map<string, Source>;
  /** The query whose names can be used here too. */
  readonly around: Scope | undefined;
  /** It stands inside another query, so each tie has to name its table (rule 61). */
  readonly isInner: boolean;
}
type Place = Pick<Scope, "workspaceId" | "around" | "isInner">;

const column = "workspace_id";

/** The text and the values of a statement, made from the same copy that was checked, or a `TypeError`. */
export function checkedStatement(
  query: Compilable<unknown> | OperationNodeSource,
  engine: Engine,
  workspaceId: string,
): { readonly sql: string; readonly parameters: readonly unknown[] } {
  if (!("toOperationNode" in query)) {
    return refuse("Only a statement of session.build can run");
  }
  // After all plugins of the builder. Its own `compile` could give another text.
  const statement = plain(query.toOperationNode()) as RootOperationNode;
  const forbidden = forbiddenPart(statement, engine);
  if (forbidden !== undefined) {
    return refuse(`This statement has a part that is not allowed: ${forbidden}`);
  }
  checkTies(statement, workspaceId);
  return toSql(statement, engine);
}

function refuse(problem: string): never {
  throw new TypeError(`${problem}. It was not sent to the database.`);
}

function checkTies(statement: RootOperationNode, workspaceId: string): void {
  const place: Place = { workspaceId, around: undefined, isInner: false };
  switch (statement.kind) {
    case "SelectQueryNode":
      checkSelect(statement, place);
      return;
    case "InsertQueryNode":
      checkInsert(statement, { ...place, sources: new Map() });
      return;
    case "UpdateQueryNode":
    case "DeleteQueryNode":
      checkChange(statement, { ...place, sources: new Map() });
      return;
    default:
      refuse("This statement is not known");
  }
}

/** Gives the place of `workspace_id` among the columns, if it is that of the call in every row (rule 65). */
function checkSelect(query: SelectQueryNode, place: Place): number | undefined {
  const { kind: _, from, joins = [], setOperations = [], ...rest } = query;
  const scope: Scope = { ...place, sources: new Map() };
  for (const source of from?.froms ?? []) {
    addSource(source, scope);
  }
  const ofJoins = joins.map((join) => ({ join, source: addSource(join.table, scope) }));
  tieAll(scope, [
    ...linksIn(rest.where?.where, scope),
    ...ofJoins.flatMap(({ join, source }) => linksOfJoin(join, source, scope)),
  ]);
  checkInner([rest, joins.map(({ on }) => on)], scope);

  const own = placeOfWorkspace(query, scope);
  // Each half is a query of its own. The server joins them by place, and takes the names from the first.
  const halves = setOperations.map(({ expression }) => checkSelect(halfOf(expression), place));
  return halves.every((half) => half === own) ? own : undefined;
}

/** Rule 63: without brackets around the half, its order or limit would count for the whole. */
function halfOf(expression: OperationNode): SelectQueryNode {
  const half = withoutBrackets(expression);
  const { orderBy, limit, offset, setOperations = [] } = half;
  if (half === expression && (orderBy ?? limit ?? offset ?? setOperations[0]) !== undefined) {
    refuse(
      'A second half of "union", "intersect" or "except" has an order, a limit, an offset or another of these three of ' +
        "its own, and that would count for the whole. Put this half into an inner query",
    );
  }
  return half;
}

const withoutBrackets = (node: OperationNode): SelectQueryNode =>
  node.kind === "ParensNode"
    ? withoutBrackets((node as OperationNode & { node: OperationNode }).node)
    : (node as SelectQueryNode);

function addSource(node: OperationNode, scope: Scope): Source {
  const { alias, node: inside } =
    node.kind === "AliasNode"
      ? (node as OperationNode & { alias: OperationNode & { name: string }; node: OperationNode })
      : { alias: undefined, node };
  const isTable = inside.kind === "TableNode";
  const name = alias?.name ?? nameOf(inside);
  for (let one: Scope | undefined = scope; one !== undefined; one = one.around) {
    if (one.sources.has(name)) {
      // MariaDB would take the outer table for a column that the inner one does not have (rule 61).
      refuse(`The name "${name}" stands twice in this statement. Give one of the tables another name with "as"`);
    }
  }
  // An inner query in "from" sees what is around this query, and not what stands beside it.
  const { workspaceId, around } = scope;
  const isTied =
    !isTable && checkSelect(inside as SelectQueryNode, { workspaceId, around, isInner: true }) !== undefined;
  const source = { isTable, isTied };
  scope.sources.set(name, source);
  return source;
}

const nameOf = (table: OperationNode): string =>
  (table as OperationNode & { table: { identifier: { name: string } } }).table.identifier.name;

/** `to` is tied as soon as `from` is. */
interface Link {
  readonly from: Source;
  readonly to: Source;
}

function linksOfJoin({ joinType, on }: JoinNode, source: Source, scope: Scope): readonly Link[] {
  if (on === undefined) {
    // The server could take the condition of the next join for this one.
    return refuse('A join has no condition. Give it one with "on"');
  }
  const links = linksIn(on.on, scope);
  // A left join keeps the rows before it, whatever its condition says (rule 54).
  return joinType === "LeftJoin" ? links.filter(({ to }) => to === source) : links;
}

/** From the conditions that always have to hold: those that stand beside an `and`, or alone. */
function linksIn(condition: OperationNode | undefined, scope: Scope): readonly Link[] {
  switch (condition?.kind) {
    case "ParensNode":
      return linksIn((condition as OperationNode & { node: OperationNode }).node, scope);
    case "AndNode": {
      const { left, right } = condition as OperationNode & { left: OperationNode; right: OperationNode };
      return [...linksIn(left, scope), ...linksIn(right, scope)];
    }
    case "BinaryOperationNode": {
      const { leftOperand, operator, rightOperand } = condition as OperationNode & {
        leftOperand: OperationNode;
        operator: OperationNode & { operator?: string };
        rightOperand: OperationNode;
      };
      const [left, right] = [workspaceOf(leftOperand, scope), workspaceOf(rightOperand, scope)];
      return operator.operator === "=" && left !== undefined && right !== undefined
        ? [
            { from: left, to: right },
            { from: right, to: left },
          ]
        : [];
    }
    default:
      return [];
  }
}

/** The source whose `workspace_id` this is. The ID of the call counts as one that is tied. */
function workspaceOf(node: OperationNode, scope: Scope): Source | undefined {
  if (node.kind === "ValueNode") {
    const { value } = node as OperationNode & { value: unknown };
    return value === scope.workspaceId ? { isTable: false, isTied: true } : undefined;
  }
  return node.kind === "ReferenceNode" ? sourceOf(node, scope) : undefined;
}

function sourceOf(reference: OperationNode, scope: Scope): Source | undefined {
  const { table, column: named } = reference as OperationNode & {
    table?: OperationNode;
    column: OperationNode & { column?: { name: string } };
  };
  if (named.column?.name !== column) {
    return undefined;
  }
  if (table === undefined) {
    // Otherwise it could be the column of another table (rule 61).
    const [only, ...others] = scope.sources.values();
    return scope.isInner || others.length > 0 ? undefined : only;
  }
  const name = nameOf(table);
  for (let one: Scope | undefined = scope; one !== undefined; one = one.around) {
    const source = one.sources.get(name);
    if (source !== undefined) {
      return source;
    }
  }
  return undefined;
}

/** Follows the links until nothing more is tied. Whatever is around this query is tied by now. Refuses the statement when a table is left. */
function tieAll({ sources }: Scope, links: readonly Link[]): void {
  for (let isDone = false; !isDone; ) {
    isDone = true;
    for (const { from, to } of links) {
      if (from.isTied && !to.isTied && to.isTable) {
        to.isTied = true;
        isDone = false;
      }
    }
  }
  for (const [name, { isTable, isTied }] of sources) {
    if (isTable && !isTied) {
      refuse(
        `The table "${name}" is not tied to the workspace. Add a condition such as ` +
          `"${name}.${column}" equals session.workspaceId, or the ${column} of a table that is tied`,
      );
    }
  }
}

/** Checks each query that stands somewhere in these parts. */
function checkInner(content: unknown, scope: Scope): void {
  if (typeof content !== "object" || content === null) {
    return;
  }
  const { kind } = content as { kind?: unknown };
  if (kind === "SelectQueryNode") {
    checkSelect(content as SelectQueryNode, { workspaceId: scope.workspaceId, around: scope, isInner: true });
  } else if (kind !== "ValueNode" && kind !== "PrimitiveValueListNode") {
    for (const part of Object.values(content)) {
      checkInner(part, scope);
    }
  }
}

function placeOfWorkspace({ selections = [] }: SelectQueryNode, scope: Scope): number | undefined {
  const names = selections.map(({ selection }) => givenName(selection));
  const place = names.indexOf(column);
  const selection = selections[place]?.selection;
  // With all columns of a table, nobody knows the places. Twice, nobody knows which one is meant.
  const isPlain = !names.includes(undefined) && names.lastIndexOf(column) === place;
  return isPlain && selection?.kind === "ReferenceNode" && sourceOf(selection, scope)?.isTied ? place : undefined;
}

/** The name of a column that a query gives. None: all columns of a table. */
function givenName(selection: OperationNode): string | undefined {
  const { alias, column: named } = selection as OperationNode & {
    alias?: { name: string };
    column?: { column?: { name: string } };
  };
  return alias?.name ?? named?.column?.name;
}

/** Rule 55: each row has the ID of the call. */
function checkInsert({ columns = [], values }: InsertQueryNode, scope: Scope): void {
  const names = columns.map((one) => one.column.name);
  const place = names.indexOf(column);
  const rows = (values as (OperationNode & { values: readonly { values: readonly unknown[] }[] }) | undefined)?.values;
  const isRight = (value: unknown) =>
    value === scope.workspaceId || (value as { value?: unknown } | null)?.value === scope.workspaceId;
  if (
    names.lastIndexOf(column) !== place ||
    rows === undefined ||
    rows.length === 0 ||
    !rows.every((row) => row.values.length === names.length && isRight(row.values[place]))
  ) {
    refuse(`Each row of an insert needs session.workspaceId as its ${column}, once`);
  }
  checkInner(rows, scope);
}

function checkChange(statement: UpdateQueryNode | DeleteQueryNode, scope: Scope): void {
  const table = statement.kind === "UpdateQueryNode" ? statement.table : statement.from.froms[0];
  if (table === undefined) {
    refuse("This statement names no table");
  }
  addSource(table, scope);
  tieAll(scope, linksIn(statement.where?.where, scope));
  if (statement.kind === "UpdateQueryNode") {
    const { updates = [] } = statement;
    if (updates.some((update) => givenName(update.column) === column || nameOfColumn(update.column) === column)) {
      refuse(`An update cannot set ${column}: a record stays in its workspace`);
    }
    checkInner(updates, scope);
  }
  checkInner(statement.where, scope);
}

const nameOfColumn = (node: OperationNode) => (node as OperationNode & { column?: { name?: string } }).column?.name;
