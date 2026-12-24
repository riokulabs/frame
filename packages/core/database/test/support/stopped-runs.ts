// Runs that end in the middle: what they change, the records they find, and how a step is made to wait.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Field, Ref } from "@unpublished/schema";
import { type DatabaseOptions, type Engine, openPool } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { expand } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase } from "./empty-database.ts";
import { journalOn, outcomeOf, type Plan } from "./history.ts";
import { recordsOf } from "./records.ts";
import { acme, birch } from "./tables.ts";
import { askServer, tablesOnServer } from "./tables-on-server.ts";

const loose = { required: false, unique: false } as const;
const text = (name: string, rest = {}): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "string", max: 100, ...loose },
  ...rest,
});
const link = (name: string, target: Ref): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "relation", target, global: false, onDelete: "restrict", ...loose },
});
const flag = (value: string): Field => ({
  ...{ ...app("fld_flag"), name: "flag", type: "enum", options: ["low", "high"], default: value },
  ...{ required: true, unique: false },
});
const due: Field = { ...app("fld_due"), name: "dueAt", type: "datetime", ...loose };
const since: Field = { ...app("fld_since"), name: "since", type: "datetime", ...loose };
const team = realCollection(app("col_team"), "team", [since]);
const named = realCollection(app("col_team"), "team", [since, text("name")]);
const ticket = (...fields: Field[]) => realCollection(app("col_ticket"), "ticket", fields);
const tag = realCollection(app("col_tag"), "tag", [link("ticket", app("col_ticket"))]);
const first = ticket(text("subject", { required: true }), text("code", { unique: true }), flag("low"));
const second = ticket(text("subject"), text("code"), flag("high"), due, link("owner", app("col_team")));
/** A new table, column, index and foreign key, another default, a rule that goes, and a table for the first text. */
export const plans: readonly [Plan, Plan] = [
  [[team, first], {}],
  [[named, second, tag], {}],
];
/** One more, that comes into the files after the run began. */
export const more: Plan = [[named, ticket(...second.fields, text("place")), tag], {}];
export const onlyIndex: readonly [Plan, Plan] = [
  [[team, ticket(due)], {}],
  [[team, realCollection(app("col_ticket"), "ticket", [due], { indexes: [[{ field: app("fld_due") }]] })], {}],
];

/** Stands in a record. No error and no line of the journal may show it. */
export const secret = "it's a secret";

/** With records, whose values have to stay. */
export async function begun(t: TestContext, engine: Engine, history: History) {
  const [one] = history.finished;
  assert.ok(one);
  const database = await emptyDatabase(t, engine);
  assert.deepEqual(await outcomeOf(expand({ database, history: { finished: [one] } })), [one.name]);
  const { add } = recordsOf(database);
  await add("team", acme, 1);
  await add("ticket", acme, 1, { subject: secret, code: "A1", flag: "high" });
  await add("ticket", birch, 1, { subject: "", code: "A1" });
  return database;
}

export const everything = async (database: DatabaseOptions) => ({
  ...{ tables: await tablesOnServer(database), journal: await journalOn(database) },
  ...{ tickets: await recordsOf(database).all("ticket"), teams: await recordsOf(database).all("team") },
});

export async function until(what: string, isSo: () => Promise<boolean> | boolean): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await isSo()) {
      return;
    }
    await sleep(25);
  }
  assert.fail(`This never came: ${what}.`);
}

/** Holds both tables as a long transaction does, until `letGo`. */
export async function holding(t: TestContext, database: DatabaseOptions) {
  const pool = await openPool({ ...database, max: 1 });
  const [held, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const using = pool.use(async ({ query }) => {
    await query("BEGIN", []);
    await query("UPDATE team SET version = version", []);
    await query("UPDATE ticket SET version = version", []);
    held.resolve();
    await free.promise;
    await query("ROLLBACK", []);
  });
  await held.promise;
  const letGo = async () => {
    free.resolve();
    await using;
    await pool.close();
  };
  t.after(letGo);
  return letGo;
}

const waiting = {
  postgres: `SELECT pid AS id FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
    AND query ~ '^(CREATE|ALTER|DROP) '`,
  mariadb: `SELECT id FROM information_schema.processlist WHERE db = DATABASE() AND state LIKE 'Waiting for%'
    AND info RLIKE '^(CREATE|ALTER|DROP) '`,
};
/** Whether a change of a table waits on the server for somebody else. */
export const isWaiting = async (database: DatabaseOptions) =>
  (await askServer(database, waiting[database.engine])).length > 0;
