// An app that lends tents, release by release. The older one writes past the framework, as if it knew nothing of `takes`.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import {
  type Answers,
  finishMigration,
  makeTestDatabase,
  openDatabase,
  planMigration,
  type RunOptions,
  readHistory,
  stored,
} from "@unpublished/database";
import { lockApp } from "@unpublished/kernel";
import { expandApp } from "../../../src/prepare/expand-app.ts";
import { readModel } from "../../../src/prepare/prepare.ts";
import { atEnd } from "../../support/at-end.ts";
import { appWith } from "../../support/example-app.ts";
import { first, setup } from "../../support/watched-server.ts";

const uuid = (last: number) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
export const [acme, birch] = [uuid(901), uuid(902)] as const;
export const idOf = uuid;
const usual = { personal: false } as const;
export const thingOf = (name: string, fields: object[] = [], more: object = {}) => ({
  ...{
    format: 1,
    id: `col_${name.replace(".", "_")}`,
    name,
    plural: `${name.split(".").at(-1)}s`,
    scope: "workspace",
    fields,
    ...more,
  },
});
export const link = (target: string, name = target) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target, onDelete: "unlink", ...usual },
});
export const period = { id: "fld_period", name: "period", type: "period", required: true, ...usual };
export const statusOf = (lost: string) => ({
  ...{ id: "fld_status", name: "status", type: "state", initial: "open", ...usual },
  states: [
    { id: "st_open", name: "open", category: "active" },
    { id: "st_lost", name: "lost", category: lost },
    { id: "st_off", name: "off", category: "canceled" },
  ],
  transitions: [
    { action: "lose", from: ["open"], to: "lost" },
    { action: "cancel", from: ["open", "lost"], to: "off" },
  ],
});
export const ofTent = { id: "tak_tent", thing: "tent", during: "period" };

/** From and to a full hour of a day that is still to come. */
export const hours = (from: number, to?: number) =>
  [from, to].map((hour) => (hour === undefined ? null : new Date(Date.UTC(2099, 0, 10, hour)).toISOString()));

export async function tentsOf(t: TestContext, files: Readonly<Record<string, unknown>>) {
  const app = await appWith({ "app.config.json": { app: "tents", plugins: [] }, ...files });
  const { name, remove, send } = await makeTestDatabase({ ...setup, name: first });
  t.after(remove);
  const address = { ...setup, name };
  let count = 0;
  /** Writes the files of the next release, and its migration. */
  const release = async (next: Readonly<Record<string, unknown>> = {}, answers?: Answers) => {
    for (const [file, content] of Object.entries(next)) {
      mkdirSync(dirname(join(app, file)), { recursive: true });
      writeFileSync(join(app, file), JSON.stringify(content));
    }
    count += 1;
    assert.ok((await lockApp(app)).ok);
    const model = await readModel(app);
    assert.ok(model.ok, JSON.stringify(model));
    const planned = await planMigration(app, model.value.model, model.value.packages, answers);
    assert.ok(planned.ok, JSON.stringify(planned));
    const finished = await finishMigration(app, { slug: `step-${count}` });
    assert.ok(finished.ok, JSON.stringify(finished));
    const read = await readHistory(app);
    assert.ok(read.ok, JSON.stringify(read));
    return read.history;
  };
  const optionsNow = async (): Promise<Omit<RunOptions, "work">> => {
    const read = await readHistory(app);
    assert.ok(read.ok);
    return { database: address, history: read.history };
  };
  /** What a person hears: how many were done, or why not. */
  const outcomeOf = async (run: typeof expandApp, more: Partial<RunOptions> = {}) => {
    const outcome = await run({ ...(await optionsNow()), ...more });
    return outcome.ok ? (outcome.stopped ?? "done") : (outcome.problems[0] ?? assert.fail());
  };
  await release();
  assert.equal(await outcomeOf(expandApp), "done");
  const database = await openDatabase({ ...address, max: 3 });
  atEnd(t, () => database.close());
  const system = {
    version: 1,
    edit_version: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const plain = (values: object) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        value !== null && /_(?:at|start|end)$/u.test(key) ? stored("datetime", String(value)) : value,
      ]),
    );
  /** A row as the older release writes it. */
  const add = (table: string, id: number, values: object, workspace = acme) =>
    database.transaction(workspace, async ({ build, run }) => {
      const collection = `app.col_${table}`;
      await run(
        build.insertInto("sys_record").values({ workspace_id: workspace, id: idOf(id), collection, state: "live" }),
      );
      await run(
        build.insertInto(table).values({ workspace_id: workspace, id: idOf(id), ...plain({ ...system, ...values }) }),
      );
    });
  const book = (
    id: number,
    tent: number,
    [from = null, to = null]: readonly (string | null)[],
    more: object = {},
    workspace = acme,
  ) =>
    add(
      "booking",
      id,
      { tent_id: idOf(tent), period_start: from, period_end: to, status: "st_open", ...more },
      workspace,
    );
  const change = (table: string, id: number, values: object, workspace = acme) =>
    database.transaction(workspace, ({ build, run }) =>
      run(build.updateTable(table).set(plain(values)).where("workspace_id", "=", workspace).where("id", "=", idOf(id))),
    );
  const remove_ = (table: string, id: number, workspace = acme) =>
    database.transaction(workspace, ({ build, run }) =>
      run(build.deleteFrom(table).where("workspace_id", "=", workspace).where("id", "=", idOf(id))),
    );
  /** The number of each record and thing, and the hours. */
  const taken = (workspace = acme) =>
    database.read(workspace, async ({ build, rows }) => {
      const all = build.selectFrom("sys_taken").select(["record", "entry", "thing", "amount", "starts_at", "ends_at"]);
      const found = await rows(all.where("workspace_id", "=", workspace).orderBy("record").orderBy("entry"), {
        ...{ record: "id", entry: "text", thing: "id", amount: "integer", starts_at: "datetime", ends_at: "datetime" },
      });
      return found.map((row) => [
        ...[Number(String(row.record).slice(-6)), row.entry, Number(String(row.thing).slice(-6)), Number(row.amount)],
        ...[row.starts_at, row.ends_at].map((at) => (at === null ? null : String(at))),
      ]);
    });
  /** As if the newest migrations were expanded two days ago. */
  const age = () => send("UPDATE sys_migration SET finished_at = '2026-01-01 00:00:00' WHERE part = 'expand'");
  const journal = async () =>
    (await send("SELECT part, step FROM sys_migration ORDER BY part, step")).map(
      (row) => `${row["part"]} ${row["step"]}`,
    );
  return { app, release, optionsNow, database, add, book, change, remove: remove_, taken, age, journal, outcomeOf };
}
/** The rows of bookings with an hour for cleaning, or without. */
export const rowOf = (id: number, tent: number, from: number, to?: number, entry = "app.tak_tent", amount = 1) => [
  ...[id, entry, tent, amount, ...hours(from, to)],
];
