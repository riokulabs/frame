// RFC 49 rules 20, 27 and 29: the tables while a plugin adds fields to tickets, goes and comes back.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Collection, Field, IndexPart } from "@unpublished/schema";
import { type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { expand, fits } from "../../src/run/run.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { agent, byExample, bySkip, skip, subject, ticket } from "../support/hidden-fields.ts";
import { expected, historyOf, letLeaseEnd, namesOf, outcomeOf, type Plan, withSameKeys } from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { recordsOf } from "../support/records.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const loose = { required: false, unique: false } as const;
const team = realCollection(app("col_team"), "team", []);
const toTeam: Field = {
  ...{ ...app("fld_team"), name: "team", type: "relation", target: app("col_team"), global: false },
  ...{ onDelete: "restrict", ...loose },
};
const own = [subject, toTeam];
const cost: Field = { ...csat("fld_cs_cst"), name: "csat_cost", type: "money", required: false };
const span: Field = { ...csat("fld_cs_spn"), name: "csat_span", type: "period", required: false };
const token = (unique: boolean): Field => ({
  ...{ ...csat("fld_cs_tok"), name: "csat_token", type: "string", max: 40, required: false, unique },
});
// In the order of a model.
const withDefault = [agent, cost, skip, span, token(false)];
const { default: _, ...skipAlone } = skip as Extract<Field, { type: "boolean" }>;
const withoutDefault = [agent, cost, skipAlone, span, token(false)];

const tickets = (fields: Field[], ...indexes: IndexPart[][]): Collection[] => [team, ticket(fields, indexes, own)];
const enabled: Plan = [tickets(withDefault, bySkip), byExample];
const without: Plan = [tickets([]), {}];
/** From the first migration on, because a unique index that comes later is made while contracting. */
const unique: Plan = [tickets([token(true)]), byExample];
/** The plugin comes, goes and comes back. */
const plans: readonly Plan[] = [without, enabled, without, enabled];
const upTo = ({ finished }: History, count: number): History => ({ finished: finished.slice(0, count) });
const agentKey = "ticket.csat_agent_id";

const added = ["csat_agent_id", "csat_cost_amount", "csat_cost_currency", "csat_skip"];
const more = ["csat_span_start", "csat_span_end", "csat_token"];
/** The number of each ticket, and of what the plugin added. */
async function seen(database: DatabaseOptions) {
  const rows = await recordsOf(database).all("ticket");
  return rows.map((row) => [row.id, ...[...added, ...more].map((name) => plain(row[name]))]);
}
/** Each engine gives a boolean and a moment in a form of its own. */
function plain(value: unknown): unknown {
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  return value === null ? null : String(value).replace(/ 00:00:00.*$/, "");
}

async function step(database: DatabaseOptions, history: History, count: number) {
  assert.deepEqual(
    await outcomeOf(expand({ database, history: upTo(history, count) })),
    namesOf(history).slice(count - 1, count),
  );
  return withSameKeys(await tablesOnServer(database));
}
const wanted = async (t: TestContext, engine: Engine, fields: Field[], indexes: IndexPart[][], ...keys: string[]) =>
  withSameKeys(await expected(t, engine, tickets(fields, ...indexes), ...keys));

const person = { kind: "person", state: "active" };
const ofCsat = (number: number) => ({
  ...{ csat_agent_id: idOf(number), csat_cost_amount: 12, csat_cost_currency: "EUR", csat_skip: "1" },
  ...{ csat_span_start: "2026-12-23 00:00:00", csat_span_end: "2026-12-24 00:00:00", csat_token: `T${number}` },
});

for (const engine of engines) {
  for (const isContracted of [false, true]) {
    const when = isContracted ? "after its index went" : "before anything was contracted";
    test(`${engine}: RFC 49 rules 20 and 27: a plugin comes, goes and comes back ${when}, and every value stays`, async (t) => {
      const database = await emptyDatabase(t, engine);
      const history = await historyOf(t, ...plans);
      const { add, change, remove } = recordsOf(database);
      await step(database, history, 1);
      await add("sys_member", acme, 1, person);
      await add("sys_member", acme, 2, person);
      await add("ticket", acme, 1);

      const whole = await step(database, history, 2);
      assert.deepEqual(whole, await wanted(t, engine, withDefault, [bySkip]));
      const nothing = [null, null, null, null, null, null, null];
      assert.deepEqual(await seen(database), [[idOf(1), ...nothing]]);
      await add("ticket", acme, 2, ofCsat(1));
      await add("ticket", acme, 3, ofCsat(2));

      assert.deepEqual(await step(database, history, 3), await wanted(t, engine, withoutDefault, [bySkip], agentKey));
      if (isContracted) {
        await askServer(database, ...(await dropIndex(database)));
        assert.deepEqual(
          withSameKeys(await tablesOnServer(database)),
          await wanted(t, engine, withoutDefault, [], agentKey),
        );
      }
      // The release without the plugin saves, creates and deletes. Nothing of the hidden field holds it up.
      await change("ticket", acme, 2, { subject: "changed" });
      await add("ticket", acme, 4, { subject: "new" });
      await add("ticket", acme, 5, { subject: "new" });
      await remove("ticket", acme, 3);
      await remove("sys_member", acme, 1);
      const values = [idOf(1), "12.0000", "EUR", "1", "2026-12-23", "2026-12-24", "T1"];
      const kept = [
        [idOf(1), ...nothing],
        [idOf(2), ...values],
        [idOf(4), ...nothing],
        [idOf(5), ...nothing],
      ];
      assert.deepEqual(await seen(database), kept);

      // The foreign key comes only while contracting, because a link can point nowhere by now.
      assert.deepEqual(await step(database, history, 4), await wanted(t, engine, withDefault, [bySkip], agentKey));
      assert.deepEqual(await seen(database), kept);
      await add("ticket", acme, 6);
      assert.deepEqual((await seen(database)).at(-1), [idOf(6), null, null, null, "0", null, null, null]);
    });
  }

  test(`${engine}: RFC 49 rules 20 and 27: an app that loses a plugin can start, and so it can when the plugin is back`, async (t) => {
    const history = await historyOf(t, ...plans);
    // The second one is brought up to date only when the plugin is back already.
    for (const counts of [[3, 4], [4]]) {
      const database = await emptyDatabase(t, engine);
      await step(database, history, 1);
      await step(database, history, 2);
      const { add } = recordsOf(database);
      await add("sys_member", acme, 1, person);
      await add("ticket", acme, 1, ofCsat(1));
      const before = await seen(database);
      let done = 2;
      for (const count of counts) {
        const release = upTo(history, count);
        assert.equal((await problemOf(database, release))?.code, "migration.not_applied");
        assert.deepEqual(await outcomeOf(expand({ database, history: release })), namesOf(release).slice(done));
        assert.equal(await problemOf(database, release), undefined);
        done = count;
      }
      assert.deepEqual(await seen(database), before);
    }
  });

  test(`${engine}: RFC 49 rule 27: an older release goes on writing the field while it is hidden, and it stays unique`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, unique, without, unique);
    const same = await step(database, history, 1);
    assert.deepEqual(same, await wanted(t, engine, [token(true)], []));
    const { add, change } = recordsOf(database);
    const isShared = { code: "database.unique" };
    await add("ticket", acme, 1, { csat_token: "T1" });
    await assert.rejects(add("ticket", acme, 2, { csat_token: "T1" }), isShared);
    assert.deepEqual(await step(database, history, 2), same);
    await assert.rejects(add("ticket", acme, 2, { csat_token: "T1" }), isShared);
    await add("ticket", acme, 2, { csat_token: "T2" });
    await add("ticket", birch, 1, { csat_token: "T1" });
    await assert.rejects(change("ticket", acme, 2, { csat_token: "T1" }), isShared);
    await change("ticket", acme, 1, { csat_token: "T3" });
    // Two of the release without the plugin have no value, and so not the same one.
    await add("ticket", acme, 3);
    await add("ticket", acme, 4);
    assert.deepEqual(await step(database, history, 3), same);
    await assert.rejects(add("ticket", acme, 5, { csat_token: "T3" }), isShared);
    const rows = await recordsOf(database).all("ticket");
    assert.deepEqual(
      rows.map((row) => row.csat_token),
      ["T3", "T2", null, null, "T1"],
    );
  });

  test(`${engine}: RFC 49 rule 29: a new database gets the column of a hidden field, without default and foreign key`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans);
    assert.deepEqual(await outcomeOf(expand({ database, history: upTo(history, 3) })), namesOf(history).slice(0, 3));
    assert.deepEqual(
      withSameKeys(await tablesOnServer(database)),
      await wanted(t, engine, withoutDefault, [], agentKey),
    );
    assert.deepEqual(await step(database, history, 4), await wanted(t, engine, withDefault, [bySkip], agentKey));
  });

  test(`${engine}: RFC 49 rule 27: cut off before and after each change, hiding and showing end as without a stop`, async (t) => {
    const history = await historyOf(t, ...plans);
    const [whole, database] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
    for (const one of [whole, database]) {
      await step(one, history, 1);
      await step(one, history, 2);
      const { add } = recordsOf(one);
      await add("sys_member", acme, 1, person);
      await add("ticket", acme, 1, ofCsat(1));
    }
    for (const count of [3, 4]) {
      if (count === 4) {
        for (const one of [whole, database]) {
          await askServer(one, ...(await dropIndex(one)));
        }
      }
      const calm = await mortal(t, whole);
      await outcomeOf(expand({ database: calm.options, history: upTo(history, count) }));
      const steps = calm.heard.filter((text) => !text.startsWith("UPDATE sys_migration"));
      assert.equal(steps.length, 2, steps.join("\n"));
      for (const at of steps) {
        for (const when of ["before", "after"] as const) {
          const { options } = await mortal(t, database, { at, when });
          await assert.rejects(expand({ database: options, history: upTo(history, count) }), {
            code: "database.unavailable",
          });
          await askServer(database, letLeaseEnd);
        }
      }
      assert.deepEqual(await step(database, history, count), withSameKeys(await tablesOnServer(whole)));
      assert.deepEqual(await seen(database), await seen(whole));
    }
  });
}

/** What keeps an app from starting with this database. */
async function problemOf(database: DatabaseOptions, release: History) {
  const open = await openDatabase(database);
  return fits(open, release).finally(() => open.close(AbortSignal.timeout(2000)));
}

/** As contracting the migration that hides the field does it. */
async function dropIndex(database: DatabaseOptions): Promise<string[]> {
  const isPostgres = database.engine === "postgres";
  const [found] = await askServer(
    database,
    isPostgres
      ? "SELECT indexname AS name FROM pg_indexes WHERE tablename = 'ticket' AND indexdef LIKE '%csat_skip%'"
      : `SELECT index_name AS name FROM information_schema.statistics
          WHERE table_schema = DATABASE() AND table_name = 'ticket' AND column_name = 'csat_skip'`,
  );
  assert.ok(found, "the index of the plugin is not there");
  return [isPostgres ? `DROP INDEX "${found.name}"` : `ALTER TABLE ticket DROP INDEX \`${found.name}\``];
}
