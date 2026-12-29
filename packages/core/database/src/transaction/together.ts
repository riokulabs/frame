// Several statements that insert or change rows, sent as one (RFC 16 rules 105 to 113).
import {
  AndNode,
  BinaryOperationNode,
  ColumnNode,
  type Compilable,
  InsertQueryNode,
  type OperationNode,
  OperatorNode,
  ParensNode,
  PrimitiveValueListNode,
  ReferenceNode,
  TableNode,
  UpdateQueryNode,
  ValueListNode,
  ValueNode,
  ValuesNode,
} from "kysely";
import type { Answer, Engine } from "../connect/connect.ts";
import { asKept, type Check, isKept } from "./kept.ts";
import { refuse } from "./refuse.ts";
import { treeOf } from "./tied.ts";
import { maximumValues, TooManyValues } from "./to-sql.ts";

interface Statement {
  readonly sql: string;
  readonly parameters: readonly unknown[];
}
interface Write {
  readonly table: string;
  /** Then its text comes again and again. With more rows, there is a text for each number of them. */
  readonly isOfOneRow: boolean;
}

/** Each is checked as if it went alone, before anything is sent. */
export function writesTogether(
  engine: Engine,
  check: Check,
  writes: readonly Compilable<unknown>[],
  workspaceId: string,
): Statement {
  const tables = new Set<string>();
  let isNamed = true;
  const statements = writes.map((write) => {
    const { table, isOfOneRow } = writeOf(treeOf(write));
    if (tables.has(table)) {
      refuse(`Two of these statements write into ${table}`);
    }
    tables.add(table);
    const statement = check(write, workspaceId);
    isNamed &&= isOfOneRow && isKept(statement);
    return statement;
  });
  const parameters = statements.flatMap((one) => one.parameters);
  if (parameters.length > maximumValues) {
    throw new TooManyValues(
      `These statements have at most ${maximumValues} values together, and not ${parameters.length}. None was sent to the database.`,
    );
  }
  const together = { sql: texts[engine](statements), parameters };
  return engine === "postgres" && isNamed ? asKept(together) : together;
}

/** Whether it writes one new row, or changes one by its ID, and reads no other table. A new value can come from the row itself. */
export function isOfOneRow(tree: OperationNode): boolean {
  if (UpdateQueryNode.is(tree)) {
    const { kind: _, table: __, updates = [], where, ...others } = tree;
    return where !== undefined && idsIn(where.where) === "one" && hasNothing(others) && !hasQuery(updates);
  }
  return writeIn(tree)?.isOfOneRow === true;
}
const hasQuery = (part: unknown): boolean =>
  typeof part === "object" &&
  part !== null &&
  (("kind" in part && part.kind === "SelectQueryNode") || Object.values(part).some(hasQuery));

/** On PostgreSQL no part sees what another one wrote, so none may read, and no two may write into one table. */
const writeOf = (tree: OperationNode): Write =>
  writeIn(tree) ??
  refuse("Together with others goes only what writes given values: new rows, or a change of rows by their IDs");

function writeIn(tree: OperationNode): Write | undefined {
  if (InsertQueryNode.is(tree)) {
    const { kind: _, into, columns: __, values, ...others } = tree;
    if (into !== undefined && values !== undefined && ValuesNode.is(values) && hasNothing(others)) {
      if (values.values.every((row) => PrimitiveValueListNode.is(row) || areValues(row))) {
        return { table: tableOf(into), isOfOneRow: values.values.length === 1 };
      }
    }
  } else if (UpdateQueryNode.is(tree)) {
    const { kind: _, table, updates = [], where, ...others } = tree;
    const ids = where && idsIn(where.where);
    if (table !== undefined && ids !== undefined && hasNothing(others)) {
      if (updates.every(({ value }) => ValueNode.is(value))) {
        return { table: tableOf(table), isOfOneRow: ids === "one" };
      }
    }
  }
  return undefined;
}

const hasNothing = (others: object): boolean => Object.values(others).every((one) => one === undefined);
const areValues = (row: OperationNode): boolean =>
  ValueListNode.is(row) && row.values.every((one) => ValueNode.is(one));
const tableOf = (node: OperationNode): string =>
  TableNode.is(node) ? node.table.identifier.name : refuse("A table has another name here");

/**
 * Whether the condition names one ID or several. Nothing if it does not, or if any part of it is more than a column compared with given
 * values: with a look into another table, the two servers would decide it from different moments.
 */
function idsIn(where: OperationNode): "one" | "several" | undefined {
  const compared = comparisonsIn(where);
  const isAllGiven = compared.every((one) => one !== undefined);
  const ofId = compared.filter((one) => one?.column === "id").map((one) => one?.operator);
  if (!isAllGiven) {
    return undefined;
  }
  return ofId.includes("=") ? "one" : ofId.includes("in") ? "several" : undefined;
}

interface Comparison {
  readonly column: string;
  readonly operator: string;
}
function comparisonsIn(where: OperationNode): readonly (Comparison | undefined)[] {
  if (AndNode.is(where)) {
    return [...comparisonsIn(where.left), ...comparisonsIn(where.right)];
  }
  if (ParensNode.is(where)) {
    return comparisonsIn(where.node);
  }
  if (!BinaryOperationNode.is(where)) {
    return [undefined];
  }
  const { leftOperand: left, operator, rightOperand: right } = where;
  const isGiven = ValueNode.is(right) || PrimitiveValueListNode.is(right) || areValues(right);
  return ReferenceNode.is(left) && ColumnNode.is(left.column) && OperatorNode.is(operator) && isGiven
    ? [{ column: left.column.column.name, operator: operator.operator }]
    : [undefined];
}

const texts: Readonly<Record<Engine, (statements: readonly Statement[]) => string>> = {
  postgres(statements) {
    let before = 0;
    const parts = statements.map(({ sql, parameters }, index) => {
      const own = before;
      before += parameters.length;
      return `w${index} AS (${sql.replace(numbered, (all, number) => (number === undefined ? all : `$${own + Number(number)}`))} RETURNING 1)`;
    });
    const counts = statements.map((_, index) => `(SELECT count(*) FROM w${index}) AS n${index}`);
    return `WITH ${parts.join(", ")} SELECT ${counts.join(", ")}`;
  },
  // Nothing is declared: MariaDB would take a column with the name of a declared variable for that variable, also in a condition.
  mariadb(statements) {
    const parts = statements.map(({ sql }, index) => `${beforePart(index)}${sql}${behindPart(index)}`);
    const counts = statements.map((_, index) => `@fw_rows_${index} AS n${index}`);
    return `${beginning}${parts.join(" ")} SELECT ${counts.join(", ")}; END`;
  },
};
/** A place of a value, and not a name that looks like one. */
const numbered = /"[^"]*"|\$(\d+)/gu;
const beginning = "BEGIN NOT ATOMIC ";
const beforePart = (index: number) => `SET @fw_part = ${index}; `;
const behindPart = (index: number) => `; SET @fw_rows_${index} = ROW_COUNT();`;

/** Says which part of the block has failed, on the same connection. */
export const questionOfPart = "SELECT @fw_part AS part";
/** Whether this is a block with several writes. */
export const isTogether = (text: string): boolean => text.startsWith(beginning);
/** The statement at this place in the block. No value stands in the text, so nothing in it looks like the end of one. */
export function partOfBlock(text: string, index: number): string {
  const [, behind = ""] = text.split(beforePart(index), 2);
  const [part = ""] = behind.split(behindPart(index), 1);
  return part;
}

/** The number of rows of each, in the order in which they were given. */
export const countsOf = ({ rows: [row = {}] }: Answer, writes: readonly unknown[]): readonly number[] =>
  writes.map((_, index) => Number(row[`n${index}`]));
