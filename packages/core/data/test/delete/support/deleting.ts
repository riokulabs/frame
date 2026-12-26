// A database with any model, in which one record at a time is deleted by somebody who may delete everything.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeAccess } from "@unpublished/access";
import { allow, type CatalogAction, defineRole } from "@unpublished/contracts";
import { keyOf, openDatabase, type Session, tablesOf } from "@unpublished/database";
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";
import { remove } from "../../../src/delete/delete.ts";
import { collect, writeHistory } from "../../../src/history/history.ts";
import { finalsOf } from "../../../src/save/finals.ts";
import { locksOf } from "../../../src/save/lock.ts";
import { type CommitHead, collectionIn, tableIn } from "../../../src/save/save.ts";
import { sightings } from "../../../src/save/versions.ts";
import { writeChange, writeNew } from "../../../src/save/write.ts";
import { ana, anaId, idOf, member, now } from "../../save/support/desk.ts";
import { rowsIn } from "../../save/support/everything.ts";
import { databaseFor, engine } from "../../support/database.ts";

export const later = "2026-12-24T08:00:00.000Z";
const app = (id: string) => ({ owner: "app", id });
/** That of a plugin has the name of the plugin before its own. */
const refOf = (name: string) => {
  const [owner = "", own] = name.split(".");
  return own === undefined ? app(`col_${owner}`) : { owner, id: `col_${own}` };
};
const base = (name: string) => ({ ...app(`fld_${name}`), name, unique: false });
export const text = (name: string): Field => ({ ...base(name), type: "string", max: 20, required: false });
export const link = (name: string, target: string, onDelete: "restrict" | "unlink" | "cascade", required = false) =>
  ({ ...base(name), type: "relation", target: app(`col_${target}`), global: false, onDelete, required }) as Field;
/** One of the states locks a record. */
export const state = (name: string): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "state", initial: app("st_open"), transitions: [] },
  states: [
    { id: "st_open", name: "open", category: "new", effects: [] },
    { id: "st_shut", name: "shut", category: "done", effects: ["locked"] },
  ],
});

/** By the name of the collection. The ones that nobody can change are append-only. */
export function modelOf(all: Readonly<Record<string, readonly Field[]>>, fixed: readonly string[] = []): Model {
  const collections = Object.entries(all).map(
    ([name, fields]): Collection => ({
      ...{ ...refOf(name), name, plural: `${name}s`, scope: "workspace", extendable: true, fields, indexes: [] },
      mode: fixed.includes(name) ? "append-only" : "normal",
      pointedAtBy: Object.entries(all).flatMap(([from, others]) =>
        others
          .filter((field) => field.type === "relation" && field.target.id === `col_${name}`)
          .map(({ id }) => ({ collection: refOf(from), field: app(id) })),
      ),
    }),
  );
  return { format: 1, hash: `sha256:${"0".repeat(64)}`, collections, core: [coreMember] };
}

export const deletes = (collection: string): CatalogAction => ({
  ...{ name: `${collection}.delete`, owner: "app", source: "collection", version: 1, summary: "Deletes one" },
  ...{ input: { id: { type: "id", settings: { collection }, required: true, nullable: false, notEmpty: false } } },
  ...{ target: "id", output: {}, takesVersion: true, systemWorkspaceOnly: false, writes: [], creates: [], changes: [] },
  ...{
    deletes: [collection],
    restores: [],
    calls: [],
    emits: [],
    rounds: {},
    permissions: [`${collection}.delete`],
    risk: "low",
  },
});

export interface Given {
  readonly collection: string;
  readonly id: string;
  readonly values?: Readonly<Record<string, unknown>>;
}

type Row = Readonly<Record<string, unknown>>;

/** Counts what is sent to the server. */
function countedBy(session: Session, sent: () => void): Session {
  const { run, rows, lock, whole } = session;
  return {
    ...session,
    run: (query) => {
      sent();
      return run(query);
    },
    rows: (query, shape) => {
      sent();
      return rows(query, shape);
    },
    lock: (table, ids, version) => {
      sent();
      return lock(table, ids, version);
    },
    whole: (table, ids, shape) => {
      sent();
      return whole(table, ids, shape);
    },
  };
}

/** `newer` is the model of the tables, as a newer release has them. Whoever deletes knows only `model`. */
export async function deletingFor(t: TestContext, model: Model, newer: Model = model) {
  const { database, tables: all, options } = await databaseFor(t, newer);
  const built = tablesOf(engine, model);
  assert.ok(built.ok, JSON.stringify(built));
  const { tables } = built;
  const older = await openDatabase({ ...options, keyOf: keyOf(tables) });
  t.after(() => older.close(AbortSignal.timeout(2000)));
  const names = model.collections.map(({ name }) => name);
  const catalog = names.map(deletes);
  const grants = model.collections.flatMap(({ name, fields }) => [
    allow(`${name}.delete`),
    allow(`${name}.read`, { fields: fields.map((field) => field.name) }),
  ]);
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [{ file: "access/all.ts", name: "all", value: defineRole("all", { grants }) }],
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { access } = outcome;
  const filledIn = ({ fields }: Collection, values: Readonly<Record<string, unknown>>) =>
    fields
      .filter(({ name }) => name in values)
      .map((field) => ({
        ...{ name: field.name, field, value: values[field.name], isGiven: true },
      }));
  let [deletions, statements] = [0, 0];
  return {
    database: older,
    /** The same records over other connections: nobody asks one database from inside its own transaction. */
    others: database,
    tables,
    /** Each in its first version. */
    add: (workspace: string, records: readonly Given[]) =>
      database.transaction(workspace, async (session) => {
        for (const { collection: name, id, values = {} } of records) {
          const collection = collectionIn(newer, name);
          const system = { id, version: 1, createdAt: now, createdBy: null, updatedAt: now, updatedBy: null };
          await writeNew(session, all, { collection, id, system, filled: filledIn(collection, values) });
        }
      }),
    /** As if it had always been so: the version stays. */
    set: (workspace: string, { collection: name, id, values = {} }: Given) =>
      database.transaction(workspace, async (session) => {
        const collection = collectionIn(newer, name);
        const system = { version: 1, updatedAt: now, updatedBy: null };
        await session.lock(tableIn(all, collection).name, [id]);
        await writeChange(session, all, {
          collection,
          id,
          editVersion: 1,
          system,
          filled: filledIn(collection, values),
        });
      }),
    /** Gives the ID of the deletion. */
    async remove(workspace: string, name: string, id: string) {
      deletions += 1;
      const head: CommitHead = {
        ...{ id: idOf(5000 + deletions), now: later, newId: () => assert.fail("No ID is needed.") },
        ...{ action: `${name}.delete`, cause: "request", caller: "member:1", member: anaId },
      };
      await older.transaction(workspace, async (given) => {
        statements = 0;
        const session = countedBy(given, () => {
          statements += 1;
        });
        const place = { model, tables, access, catalog, session };
        const [history, finals, sights] = [collect(), finalsOf(place), sightings()];
        const own = { ...place, head, history, finals, seen: sights, locks: sights.noting(locksOf(place)) };
        const part = { name: head.action, place: 0, asked: true };
        await remove(own, { collection: collectionIn(model, name), part, bearers: [member("all")], id }, {});
        await finals.check();
        await writeHistory(session, head, [{ name: head.action, by: ana, asked: true }], history.runs());
      });
      return head.id;
    },
    /** Those of the last deletion, without its begin and its end. */
    statements: () => statements,
    /** The rows of each table by its name, in a fixed order. An empty table is left out. */
    async rows(workspace: string): Promise<Readonly<Record<string, readonly Row[]>>> {
      const found = await database.read(workspace, (session) => rowsIn(session, all));
      const sorted = Object.entries(found).map(([name, own]) => [
        name,
        (own as Row[]).toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
      ]);
      return Object.fromEntries(sorted);
    },
  };
}
