// One condition, asked four times: by the rules, by `holds`, and by each database.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { checkedParams, holds, type Loaded, type Params, type Plain, plainOf } from "@unpublished/conditions";
import { type StoredValue, whereOf } from "../../src/conditions/conditions.ts";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, stored } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { type Case, caseFrom, singleComparisons } from "../support/generated-conditions.ts";
import { pickFrom } from "../support/generated-ties.ts";
import { relatedTo, truthOf } from "../support/rules.ts";
import { acme, birch } from "../support/ties.ts";
import {
  col,
  fill,
  fld,
  idOf,
  type Link,
  type Name,
  type Row,
  tablesFor,
  type World,
  worldFrom,
} from "../support/worlds.ts";

const worlds: Readonly<Record<string, World>> = { [acme]: worldFrom(pickFrom(1)), [birch]: worldFrom(pickFrom(2)) };
const shown = (): Plain => ({ field: fld("shown"), op: "eq", form: "boolean", value: true });

async function desk(t: TestContext, engine: Engine, content = worlds) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
  const calls = callsOf(engine, pool);
  const tables = tablesFor(engine);
  /** The IDs of the records that fit, as the database says. */
  const find = async (session: Session, name: Name, plain: Plain, params?: Params, write: StoredValue = stored) => {
    const at = { tables, collection: col(name), name: "t" };
    const query = session.build
      .selectFrom(`${name} as t`)
      .select("t.id")
      .where("t.workspace_id", "=", session.workspaceId);
    const rows = await session.rows(query.where(whereOf(at, plain, write, params)), { id: "id" });
    return rows.map(({ id }) => id).toSorted();
  };
  const close = () => pool.close(AbortSignal.timeout(2000));
  await fill(engine, pool, content).catch(async (error) => {
    await close();
    throw error;
  });
  return { ...calls, find, [Symbol.asyncDispose]: close };
}

/** A record as `holds` takes it. It gives hidden ones too: the condition has to leave them out. */
const loaded = (world: World, row: Row, params: Params): Loaded => ({
  value(field) {
    assert.ok("id" in field);
    const link = field.id.slice("fld_".length) as Link;
    return link in row.links ? (row.links[link]?.id ?? null) : (row.values[field.id] ?? null);
  },
  has: (relation, condition) =>
    relatedTo(world, row, relation).some((one) => holds(condition, loaded(world, one, params), params)),
});
const idsOf = (rows: readonly Row[]) => rows.map(({ id }) => id).toSorted();

/** Asks all four, or three on one server, and gives the operators of the condition with what they found. */
async function answers(session: Session, find: Awaited<ReturnType<typeof desk>>["find"], one: Case, seen: Set<string>) {
  const { kind, name, condition } = one;
  const world = worlds[session.workspaceId] as World;
  const params: Params = { [checkedParams]: one.params };
  const plain = plainOf(one, shown);
  const asked = { kind, world, seen, params: one.params };
  const byRules = idsOf(world[name].filter((row) => truthOf(asked, row, condition) === true));
  const what = () => JSON.stringify(one, (_, value) => (value === undefined ? "no value" : value), 1);
  assert.deepEqual(
    idsOf(world[name].filter((row) => holds(plain, loaded(world, row, params), params))),
    byRules,
    what(),
  );
  assert.deepEqual(await find(session, name, plain, params), byRules, what());
  seen.add(
    `${kind} ${byRules.length === 0 ? "finds none" : byRules.length === world[name].length ? "finds all" : "finds some"}`,
  );
  return { plain, found: byRules.length, of: world[name].length };
}

for (const engine of engines) {
  test(`${engine}: RFC 21 rules 18 to 21 and 29 to 31: each comparison with each value finds the same as in memory`, async (t) => {
    await using open = await desk(t, engine);
    const outcomes = new Map<string, Set<string>>();
    await open.read(acme, async (session) => {
      for (const condition of singleComparisons()) {
        const one: Case = { kind: "access", name: "task", condition, params: {} };
        const { plain, found, of } = await answers(session, open.find, one, new Set());
        assert.ok("op" in plain);
        const about = `${"id" in plain.field ? plain.field.id : "the currency"} ${plain.op}`;
        const outcome = outcomes.get(about) ?? new Set();
        outcomes.set(about, outcome);
        if (found > 0) {
          outcome.add("finds");
        }
        if (found < of) {
          outcome.add("leaves out");
        }
      }
    });
    // 14 for each of the 2 texts, 10 for each of the 8 with an order, 4 for true and false, 6 for an amount, 4 for its currency.
    assert.equal(outcomes.size, 122);
    const without = [...outcomes].filter(([, outcome]) => outcome.size < 2).map(([about]) => about);
    assert.deepEqual(without, []);
  });

  test(`${engine}: RFC 21 rules 12 to 17, 27, 28, 34 and 37: 400 generated conditions find the same in each workspace`, async (t) => {
    await using open = await desk(t, engine);
    const seen = new Set<string>();
    const cases = Array.from({ length: 400 }, (_, seed) => caseFrom(pickFrom(seed)));
    let different = 0;
    const counts: number[][] = [];
    for (const workspace of [acme, birch]) {
      await open.read(workspace, async (session) => {
        const found: number[] = [];
        for (const one of cases) {
          found.push((await answers(session, open.find, one, seen)).found);
        }
        counts.push(found);
      });
    }
    different = cases.filter((_, index) => counts[0]?.[index] !== counts[1]?.[index]).length;
    assert.ok(different > 130, `only ${different} conditions tell the two workspaces apart`);
    const needed = [
      ...["not", "some", "every", "none"].flatMap((word) => [`${word} true`, `${word} false`, `${word} unknown`]),
      ...["filter", "access"].flatMap((kind) => [`${kind} finds none`, `${kind} finds some`, `${kind} finds all`]),
      ...[
        "another currency for filter",
        "another currency for access",
        "a param without a value",
        "an empty param for contains",
        "an empty param for startsWith",
        "a link to a hidden record",
        ...["ieq", "icontains", "istartsWith"],
      ],
      ...["watchers", "watched"].flatMap((side) =>
        ["some", "every", "none"].flatMap((word) => [true, false, "unknown"].map((one) => `${side} ${word} ${one}`)),
      ),
    ];
    assert.deepEqual(
      needed.filter((one) => !seen.has(one)),
      [],
    );
  });

  test(`${engine}: RFC 21 rule 27: a record of another workspace is never found, also when a link leads there`, async (t) => {
    const row = (name: Name, number: number, to: Row["links"] = {}, watchers: Row[] = []): Row => ({
      ...{ id: idOf(name, number), links: to, watchers },
      values: { fld_name: "wanted", fld_shown: true },
    });
    const foreign = row("ticket", 7);
    const watcher = row("customer", 7);
    const content = {
      [acme]: { customer: [], ticket: [row("ticket", 1, {}, [watcher])], task: [row("task", 1, { ticket: foreign })] },
      [birch]: { customer: [watcher], ticket: [foreign], task: [row("task", 2, { ticket: row("ticket", 1) })] },
    };
    await using open = await desk(t, engine, content);
    const wanted: Plain = { field: fld("name"), op: "eq", form: "text", value: "wanted" };
    const ofTicket = { relation: { to: fld("ticket") }, collection: col("ticket") };
    const tasks = { relation: { from: { collection: col("task"), field: fld("ticket") } }, collection: col("task") };
    await open.read(acme, async (session) => {
      assert.deepEqual(await open.find(session, "task", wanted), [idOf("task", 1)]);
      assert.deepEqual(await open.find(session, "task", { ...ofTicket, some: { and: [] } }), []);
      assert.deepEqual(await open.find(session, "task", { ...ofTicket, none: wanted }), [idOf("task", 1)]);
      assert.deepEqual(await open.find(session, "ticket", { ...tasks, some: { and: [] } }), []);
      assert.deepEqual(await open.find(session, "ticket", { ...tasks, none: wanted }), [idOf("ticket", 1)]);
      const watchers = { relation: { to: fld("watchers") }, collection: col("customer"), several: true } as const;
      assert.deepEqual(await open.find(session, "ticket", { ...watchers, some: wanted }), []);
      assert.deepEqual(await open.find(session, "ticket", { ...watchers, none: wanted }), [idOf("ticket", 1)]);
    });
  });
}
