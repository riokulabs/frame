// The text of a statement that was checked, and its values as a driver takes them (RFC 16 rules 38 to 41 and 69).
import {
  createQueryId,
  MysqlQueryCompiler,
  type OperationNode,
  OperationNodeTransformer,
  PostgresQueryCompiler,
  type QueryId,
  type RootOperationNode,
  ValueNode,
} from "kysely";
import type { Engine } from "../connect/connect.ts";
import { asParameter, sqlOf } from "./values.ts";

const compilers = { postgres: PostgresQueryCompiler, mariadb: MysqlQueryCompiler };
/** In one statement. Both servers take at most 65,535. */
export const maximumValues = 60_000;

export function toSql(statement: RootOperationNode, engine: Engine) {
  const queryId = createQueryId();
  // What `stored` gave becomes a part of the statement only here, after the check.
  const tree = new ValuesFor(engine).transformNode(statement, queryId);
  const { sql, parameters } = new compilers[engine]().compileQuery(tree, queryId);
  if (parameters.length > maximumValues) {
    throw new TypeError(
      `A statement has at most ${maximumValues} values, and this one has ${parameters.length}. It was not sent to the database.`,
    );
  }
  return { sql, parameters: parameters.map(asParameter) };
}

/** Puts the SQL for one server in the place of each value that `stored` made. */
class ValuesFor extends OperationNodeTransformer {
  readonly #engine: Engine;

  constructor(engine: Engine) {
    super();
    this.#engine = engine;
  }

  protected override transformNodeImpl<T extends OperationNode>(node: T, queryId?: QueryId): T {
    return ValueNode.is(node)
      ? (sqlOf(this.#engine, node) as OperationNode as T)
      : super.transformNodeImpl(node, queryId);
  }
}
