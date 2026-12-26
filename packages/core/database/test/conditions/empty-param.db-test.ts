// An empty text as a param, judged by the records that come back, in memory and from the server (RFC 21 rules 13 and 14).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  type CheckedCondition,
  holds,
  type Item,
  type Kind,
  type Loaded,
  type Operator,
  type Params,
  type Plain,
  plainOf,
} from "@unpublished/conditions";
import { paramsOf } from "@unpublished/schema";
import { whereOf } from "../../src/conditions/conditions.ts";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import { text } from "../../src/tables/columns.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { ofTicket, storedFor, tables, tasksOfTicket } from "../support/conditions.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const idOf = (place: number) => `019b0000-0000-7000-8000-00000000000${place}`;
/** Each ticket has the task that stands at its own place. The last one has none. */
const labels = { gap: null, empty: "", text: "a b" } as const;
const names = ["gap", "empty", "text"] as const;
type Name = (typeof names)[number];

const all = (): Plain => ({ and: [] });
const label = { field: app("fld_first"), form: "text" } as const;
const isGap: CheckedCondition = { ...label, op: "isEmpty" };
const given = (op: Operator): CheckedCondition => ({ ...label, op, value: { param: "mine" } });

type About = "task" | "ticket";
type Row = [what: string, about: About, condition: CheckedCondition, found: readonly Name[]];

/** What a param without a value gives. "Unknown" is never found, and swallows neither a true part nor a false one. */
function withoutValue(op: Operator): Row[] {
  const one = given(op);
  const rows: Row[] = [
    ["alone", "task", one, []],
    ["not", "task", { not: one }, []],
    ["not, around or", "task", { not: { or: [one, isGap] } }, []],
    ["or, with a true part", "task", { or: [one, isGap] }, ["gap"]],
    ["not, around and with a false part", "task", { not: { and: [one, isGap] } }, ["empty", "text"]],
  ];
  for (const how of ["some", "every", "none"]) {
    const ofTasks = { ...tasksOfTicket, [how]: one } as unknown as CheckedCondition;
    const ofOne = { ...ofTicket, some: ofTasks } as unknown as CheckedCondition;
    rows.push([how, "ticket", ofTasks, []], [`not ${how}`, "ticket", { not: ofTasks }, []]);
    rows.push([`${how}, behind a link`, "task", ofOne, []], [`not ${how}, behind a link`, "task", { not: ofOne }, []]);
  }
  return rows;
}

async function desk(t: TestContext, engine: Engine) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
  const key = "workspace_id uuid NOT NULL, id uuid NOT NULL, PRIMARY KEY (workspace_id, id)";
  await pool.use(async (connection) => {
    await connection.query(`CREATE TABLE ticket (${key})`, []);
    // As the framework makes it. With the collation of the server, MariaDB takes an empty text and a space for the same.
    const { type } = text(engine, "varchar(200)");
    await connection.query(`CREATE TABLE task (${key}, label ${type}, ticket_id uuid)`, []);
  });
  const { transaction, read } = callsOf(engine, pool);
  await transaction(acme, async ({ build, run }) => {
    const rows = [...names.keys()].map((place) => ({ workspace_id: acme, id: idOf(place) }));
    await run(build.insertInto("ticket").values([...rows, { workspace_id: acme, id: idOf(names.length) }]));
    const tasks = rows.map((row, place) => ({ ...row, label: labels[names[place] as Name], ticket_id: row.id }));
    await run(build.insertInto("task").values(tasks));
  });
  return { pool, read };
}

/** The same records in memory. The place of a task is that of its ticket. */
function loaded(about: About, name: Name, params: Params): Loaded {
  return {
    value: (field): Item | null =>
      "id" in field && field.id === "fld_first" && about === "task" ? labels[name] : null,
    has: (relation, condition) => holds(condition, loaded("to" in relation ? "ticket" : "task", name, params), params),
  };
}

for (const engine of engines) {
  test(`${engine}: RFC 21 rule 13: an empty text as a param opens nothing for contains and startsWith`, async (t) => {
    const { pool, read } = await desk(t, engine);
    const check = async (kind: Kind, value: unknown, [what, about, condition, found]: Row) => {
      const { params } = paramsOf({ mine: { type: "string", list: false } }, kind, { mine: value });
      const plain = plainOf({ kind, condition }, all);
      const text = `${kind} ${JSON.stringify(value)} ${what} ${JSON.stringify(condition)}`;
      const inMemory = names.filter((name) => holds(plain, loaded(about, name, params), params));
      assert.deepEqual(inMemory, found, `in memory: ${text}`);
      const records = await read(acme, ({ build, rows }) => {
        const where = whereOf({ tables, collection: app(`col_${about}`), name: "t" }, plain, storedFor[engine], params);
        const query = build.selectFrom(`${about} as t`).select("t.id").where("t.workspace_id", "=", acme);
        return rows(query.where(where).orderBy("t.id"), { id: "id" });
      });
      assert.deepEqual(
        records.map(({ id }) => id),
        found.map((name) => idOf(names.indexOf(name))),
        text,
      );
    };
    try {
      for (const op of ["contains", "startsWith"] as const) {
        for (const value of [undefined, null, ""]) {
          for (const row of withoutValue(op)) {
            await check("access", value, row);
          }
        }
        await check("access", "a", ["a text", "task", given(op), ["text"]]);
        await check("access", "a", ["not a text", "task", { not: given(op) }, ["empty"]]);
        const isPart = op === "contains";
        await check("access", " ", ["a space", "task", given(op), isPart ? ["text"] : []]);
        await check("access", " ", ["not a space", "task", { not: given(op) }, isPart ? ["empty"] : ["empty", "text"]]);
        // Rule 13 reaches neither of these.
        const written: CheckedCondition = { ...label, op, value: "" };
        await check("access", "", ["written into the condition", "task", written, ["empty", "text"]]);
        await check("access", "", ["not, written into it", "task", { not: written }, []]);
        await check("filter", "", ["a filter", "task", given(op), ["empty", "text"]]);
        await check("filter", "", ["not, a filter", "task", { not: given(op) }, ["gap"]]);
      }
      const same: CheckedCondition = { ...label, op: "eq", value: { param: "mine" } };
      await check("access", "", ["another comparison", "task", same, ["empty"]]);
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
