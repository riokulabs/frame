// The text of a statement that was checked, and its values as a driver takes them (RFC 16 rules 38 to 41 and 69).
import {
  CastNode,
  createQueryId,
  MysqlQueryCompiler,
  type OperationNode,
  OperationNodeTransformer,
  PostgresQueryCompiler,
  PrimitiveValueListNode,
  type QueryId,
  type RootOperationNode,
  ValueNode,
} from "kysely";
import type { Engine } from "../connect/connect.ts";
import { type Keyed, throughKeys } from "./through-keys.ts";
import { asParameter, sqlOf } from "./values.ts";

const compilers = { postgres: PostgresQueryCompiler, mariadb: MysqlQueryCompiler };
/** In one statement. Both servers take at most 65,535. */
export const maximumValues = 60_000;
export class TooManyValues extends TypeError {}

/** `by`: for whom it is, and which keys the tables have. */
export function toSql(statement: RootOperationNode, engine: Engine, by: Keyed) {
  // What `stored` gave becomes a part of the statement only here, after the check.
  const { sql, parameters } = compiled(new ValuesFor(engine), statement, engine, by);
  if (parameters.length > maximumValues) {
    throw new TooManyValues(
      `A statement has at most ${maximumValues} values, and this one has ${parameters.length}. It was not sent to the database.`,
    );
  }
  return { sql, parameters: parameters.map(asParameter) };
}

/** Every text that a session sends is written here. */
function compiled(change: OperationNodeTransformer, statement: RootOperationNode, engine: Engine, by: Keyed) {
  const queryId = createQueryId();
  // MariaDB looks into the index itself.
  const tree = change.transformNode(engine === "postgres" ? throughKeys(statement, by) : statement, queryId);
  const { sql, parameters } = new compilers[engine]().compileQuery(tree, queryId);
  return { sql, parameters };
}

/** The text of a statement without its values. */
export interface Slotted {
  readonly sql: string;
  /** For each parameter, the number of the value that it gets. */
  readonly places: readonly number[];
}

/** `places` has a number for each node with a value, and for a list that of its first. */
export function slottedSql(
  statement: RootOperationNode,
  engine: Engine,
  places: ReadonlyMap<unknown, number>,
  by: Keyed,
): Slotted {
  const { sql, parameters } = compiled(new SlotsFor(engine, places), statement, engine, by);
  return { sql, places: parameters.map(Slot.read) };
}

/** Stands in the place of a value, so that none can get into what is kept. */
class Slot {
  readonly #place: number;

  constructor(place: number) {
    this.#place = place;
  }

  static read(this: void, value: unknown): number {
    if (typeof value === "object" && value !== null && #place in value) {
      return value.#place;
    }
    throw new TypeError("A value has no place in the form of its statement. It was not sent to the database.");
  }
}

class SlotsFor extends OperationNodeTransformer {
  readonly #engine: Engine;
  readonly #places: ReadonlyMap<unknown, number>;

  constructor(engine: Engine, places: ReadonlyMap<unknown, number>) {
    super();
    this.#engine = engine;
    this.#places = places;
  }

  protected override transformNodeImpl<T extends OperationNode>(node: T, queryId?: QueryId): T {
    const place = this.#places.get(node);
    if (place === undefined) {
      return super.transformNodeImpl(node, queryId);
    }
    if (PrimitiveValueListNode.is(node)) {
      const slots = node.values.map((_, index) => new Slot(place + index));
      return PrimitiveValueListNode.create(slots) as OperationNode as T;
    }
    const slot = ValueNode.create(new Slot(place));
    const sent = sqlOf(this.#engine, node as OperationNode as ValueNode);
    return (CastNode.is(sent) ? CastNode.create(slot, sent.dataType) : slot) as OperationNode as T;
  }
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
