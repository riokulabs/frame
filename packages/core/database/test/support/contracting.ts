// Migrations that were expanded and wait to be contracted, for the tests of both: the run, and the look that changes nothing.
import assert from "node:assert/strict";
import type { Field } from "@unpublished/schema";
import { type Database, type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { expand, fits } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { fillingIn } from "./filling.ts";
import { agent, byExample, byNps, nps, rank, ticket } from "./hidden-fields.ts";
import { journalOn, namesOf, outcomeOf, type Plan, start } from "./history.ts";
import { recordsOf } from "./records.ts";
import { askServer, tablesOnServer } from "./tables-on-server.ts";

export const text = (name: string, unique = false): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "string", max: 100, required: false, unique },
});
export const plan = (...fields: Field[]): Plan => [[realCollection(app("col_ticket"), "ticket", fields)], {}];
export const first = plan(text("code"));
/** The code becomes unique, and each ticket gets a place. A column has no default for a text, so the older release leaves it empty. */
export const stricter: Plan = [
  ...[plan(text("code", true), { ...text("place"), required: true } as Field)[0], {}],
  { fill: [{ collection: app("col_ticket"), field: app("fld_place"), value: "north" }] },
] as const;
/** The older release may leave both out again. */
export const looser: Plan = [plan(text("code"), text("place"))[0], {}];
/** A place that each ticket gets, beside a code that goes. */
export const mixed: Plan = [
  ...[plan({ ...text("place"), required: true } as Field)[0], {}],
  {
    confirm: [{ collection: app("col_ticket"), field: app("fld_code"), change: "remove" }],
    fill: [{ collection: app("col_ticket"), field: app("fld_place"), value: "north" }],
  },
] as const;

const team = realCollection(app("col_team"), "team", []);
const score = realCollection(nps("col_np_scr"), "nps.score", [
  { ...nps("fld_np_txt"), name: "text", type: "string", max: 100, required: false, unique: false },
]);
const lead: Field = {
  ...{ ...app("fld_lead"), name: "lead", type: "relation", target: app("col_team"), global: false },
  ...{ onDelete: "restrict", required: false, unique: true },
};
const strict = [text("code", true), lead, { ...text("place"), required: true } as Field];
/**
 * The plugins csat and nps go, and csat comes back with the rules of the app: a code that is there once, a place for each ticket, and a
 * team that leads one ticket at most.
 */
export const allRules: readonly [Plan, Plan, Plan] = [
  [[team, score, ticket([agent, rank], [], [text("code")])], { ...byExample, ...byNps }],
  [[team, ticket([], [], [text("code")])], {}],
  [
    [team, ticket([agent], [], strict)],
    byExample,
    { fill: [{ collection: app("col_ticket"), field: app("fld_place"), value: "north" }] },
  ],
];
/** What stands there in the end: also what nps left. */
export const withAllRules = [team, score, ticket([agent, rank], [], strict)];

/** Two that only add, so that nothing is left to do. */
export const adding = [plan(text("code"), text("memo")), plan(text("code"), text("memo"), text("place"))] as const;
export const removing: Plan = [
  ...[plan()[0], {}],
  { confirm: [{ collection: app("col_ticket"), field: app("fld_code"), change: "remove" }] },
] as const;
export const columns = { fld_place: "place" };

export const ago = {
  postgres: (seconds: number) => `clock_timestamp() - interval '${seconds} seconds'`,
  mariadb: (seconds: number) => `UTC_TIMESTAMP(3) - INTERVAL ${seconds} SECOND`,
};
export const day = 24 * 3600;
/** As if the newest migration, or the one of this name, was expanded to the end so long ago. It began long before. */
export const age = (database: DatabaseOptions, seconds: number, name: string) =>
  askServer(
    database,
    `UPDATE sys_migration SET started_at = ${ago[database.engine](9 * day)},
      finished_at = ${ago[database.engine](9 * day)} WHERE part = 'expand' AND name = '${name}'`,
    `UPDATE sys_migration SET finished_at = ${ago[database.engine](seconds)}
      WHERE part = 'expand' AND step = 'end' AND name = '${name}'`,
  );

/** Of a release that has only the first files. */
export const release = ({ finished }: History, count: number): History => ({ finished: finished.slice(0, count) });
export async function as<T>(options: DatabaseOptions, work: (database: Database) => Promise<T>): Promise<T> {
  const database = await openDatabase(options);
  return work(database).finally(() => database.close());
}
export const answer = (options: DatabaseOptions, history: History) =>
  as(options, async (database) => (await fits(database, history))?.code ?? "fits");
export const everything = async (database: DatabaseOptions) => ({
  ...{ tables: await tablesOnServer(database), journal: await journalOn(database) },
  tickets: await recordsOf(database).all("ticket"),
});
export async function expanded(t: Parameters<typeof start>[0], engine: Engine, ...plans: readonly Plan[]) {
  const [one = first, ...later] = plans;
  const begun = await start(t, engine, one, ...later);
  const { database, history } = begun;
  const filling = fillingIn(database, columns);
  assert.deepEqual(await outcomeOf(expand({ database, history, work: filling.work })), namesOf(history).slice(1));
  const names = namesOf(history);
  return { ...begun, filling, names, last: names.at(-1) ?? "" };
}
