// Statements by chance: joins, inner queries, halves and changes. Each table has one tie to the workspace, and now and
// then one that only looks like a tie.
import { createHash } from "node:crypto";
import type { Expression, ExpressionBuilder, Kysely, SelectQueryBuilder, SqlBool } from "kysely";
import type { Engine } from "../../src/connect/connect.ts";
import { builders, type Statement } from "./statements.ts";
import { acme, birch } from "./ties.ts";

type Tables = Record<string, Record<string, unknown>>;
type E = ExpressionBuilder<Tables, string>;
type Query = SelectQueryBuilder<Tables, string, Record<string, unknown>>;
type Column = "workspace_id" | "id" | "mark";
export type Pick = <T>(items: readonly T[]) => T;

/** The same choices for the same seed, so that a failure can be repeated. */
export function pickFrom(seed: number): Pick {
  let count = 0;
  return (items) => {
    count += 1;
    const number = createHash("sha256").update(`${seed} ${count}`).digest().readUInt32BE(0);
    return items[number % items.length] as (typeof items)[number];
  };
}

interface Making {
  readonly engine: Engine;
  readonly build: Kysely<Tables>;
  readonly pick: Pick;
  /** The number of the tie that is left out. */
  readonly without: number | undefined;
  names: number;
  ties: number;
}

/** What says nothing about the workspace. Both workspaces have the same IDs. */
const other = (e: E, name: string) => e(`${name}.id`, "<>", "none");

const wrongTies: readonly ((e: E, name: string) => Expression<SqlBool>)[] = [
  (e, name) => e(`${name}.workspace_id`, "in", [acme, birch]),
  (e, name) => e(`${name}.workspace_id`, "<>", "019b0000-0000-7000-8000-0000000000ff"),
  (e, name) => e.or([e(`${name}.workspace_id`, "=", acme), e(`${name}.id`, "=", "1")]),
  (e, name) => e(`${name}.author`, "=", acme),
  (e, name) => e(`${name}.workspace_id`, "=", e.ref(`${name}.workspace_id`)),
  (e, name) => e(`${name}.workspace_id`, "=", birch),
];

/** `near` are the names whose tables have a tie of their own. */
function tie(making: Making, e: E, name: string, near: readonly string[]): Expression<SqlBool> {
  const { pick } = making;
  const to = pick([undefined, ...near]);
  const isFirst = pick([true, false]);
  const wrong = pick(wrongTies);
  const isWrong = pick([true, ...Array.from({ length: 11 }, () => false)]);
  making.ties += 1;
  if (making.ties === making.without) {
    return other(e, name);
  }
  if (isWrong) {
    return wrong(e, name);
  }
  const own = e.ref(`${name}.workspace_id`);
  const from = to === undefined ? e.val<unknown>(acme) : e.ref(`${to}.workspace_id`);
  return isFirst ? e(own, "=", from) : e(from, "=", own);
}

/** `around` are the names that can be used from outside, and `columns` what it gives, in this order. */
function select(making: Making, depth: number, around: readonly string[], columns: readonly Column[]): Query {
  const { engine, build, pick } = making;
  // On MariaDB, an inner query in "from" sees nothing of what is around it, nor does a half beside an "intersect".
  const seen = engine === "postgres" ? around : [];
  const next = () => {
    making.names += 1;
    return `t${making.names}`;
  };
  const source = (name: string) => {
    const isInner = depth < 2 && pick([true, false, false]);
    const given = pick<readonly Column[]>([
      ["workspace_id", "id", "mark"],
      ["mark", "workspace_id", "id"],
    ]);
    return isInner
      ? { table: select(making, depth + 1, seen, given).as(name), isInner }
      : { table: `${pick(["ticket", "team", "message"])} as ${name}`, isInner };
  };
  const first = next();
  const { table, isInner } = source(first);
  let query = build.selectFrom(table as "ticket") as unknown as Query;
  if (!isInner) {
    query = query.where((e) => tie(making, e, first, around));
  }
  const names = [first];
  for (let more = pick([0, 0, 1, 2]); more > 0; more -= 1) {
    query = join(making, query, { name: next(), names, around, source });
  }
  if (depth < 2 && pick([true, false, false])) {
    const inner = select(making, depth + 1, [...around, ...names], ["id"]);
    query = pick([true, false])
      ? query.where((e) => e.exists(inner))
      : query.where(`${first}.id`, pick(["in", "not in"]), inner);
  }
  const from = pick(names);
  const whole = query.select(columns.map((column) => `${from}.${column}`));
  if (!pick([true, false, false, false])) {
    return whole;
  }
  return whole[pick(["union", "intersect", "except"] as const)](select(making, depth + 1, seen, columns));
}

/** The types of Kysely want to know each name of a table beforehand. */
interface On {
  onRef(left: string, operator: "=", right: string): On;
  on(condition: (e: E) => Expression<SqlBool>): On;
}
type Joins = Record<"innerJoin" | "leftJoin", (table: unknown, condition: (on: On) => On) => Query>;

interface Joined {
  readonly name: string;
  readonly names: string[];
  readonly around: readonly string[];
  readonly source: (name: string) => { table: unknown; isInner: boolean };
}
function join(making: Making, query: Query, { name, names, around, source }: Joined): Query {
  const { pick } = making;
  const { table, isInner } = source(name);
  const near = [...around, ...names];
  const isOn = isInner || pick([true, true, false]);
  const kind = pick(["innerJoin", "leftJoin"] as const);
  const [before = ""] = names;
  names.push(name);
  const condition = (on: On): On => {
    const byId = on.onRef(`${name}.id`, "=", `${before}.id`);
    return isOn && !isInner ? byId.on((e) => tie(making, e, name, near)) : byId;
  };
  const joined = (query as unknown as Joins)[kind](table, condition);
  return isOn ? joined : joined.where((e) => tie(making, e, name, near));
}

function change(making: Making): Statement {
  const { build, pick } = making;
  const table = pick(["ticket", "team", "message"]);
  const inner = pick([true, false]) ? select(making, 1, [table], ["id"]) : undefined;
  const where = (e: E) => e.and([tie(making, e, table, []), ...(inner === undefined ? [] : [e.exists(inner)])]);
  return pick([true, false])
    ? build
        .updateTable(table)
        .set({ mark: "changed" })
        .where((e) => where(e as unknown as E))
    : build.deleteFrom(table).where((e) => where(e as unknown as E));
}

/** `ties` says how many it has. `without` leaves out one of them, and changes nothing else. */
export function generatedStatement(engine: Engine, seed: number, without?: number) {
  const build = builders[engine] as unknown as Kysely<Tables>;
  const making: Making = {
    ...{ engine, build },
    pick: pickFrom(seed),
    without,
    names: 0,
    ties: 0,
  };
  const statement: Statement = making.pick([true, false, false])
    ? change(making)
    : select(making, 0, [], ["id", "mark"]);
  return { statement, ties: making.ties };
}
