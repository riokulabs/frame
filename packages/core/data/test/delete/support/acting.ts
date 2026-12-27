// A database with any model, in which an action deletes with the rights of a test.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import type { DataAccess } from "@unpublished/contracts";
import type { Database, Table } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { remove } from "../../../src/delete/delete.ts";
import { giveOut } from "../../../src/give-out/give-out.ts";
import { restore } from "../../../src/restore/restore.ts";
import { historyOf } from "../../../src/run/history-of.ts";
import { type Emitted, type NamedRecord, type PartAccess, type StoredPast, savesOf } from "../../../src/save/save.ts";
import { acme, ana, anaId, idOf } from "../../save/support/desk.ts";
import { deletes, deletingFor, later } from "./deleting.ts";

interface World {
  readonly model: Model;
  /** The roles and the restrictions, by the name of each. */
  readonly own: Readonly<Record<string, unknown>>;
  /** What each action from code has under `writes`. */
  readonly actions?: Readonly<Record<string, readonly string[]>>;
  /** Without it, a test that needs a new ID fails. */
  readonly newId?: () => string;
}

interface Release extends World {
  readonly database: Database;
  readonly tables: readonly Table[];
  readonly past?: StoredPast;
  /** So no two releases give a commit the same ID. */
  readonly from?: number;
  readonly workspace?: string;
}

/** What one release of an app does in the database. */
export function releaseOn(release: Release) {
  const { model, own, actions = {}, database, tables, past, from = 700_000, workspace = acme } = release;
  const { newId = () => assert.fail("No ID is needed.") } = release;
  const catalog = [
    ...model.collections.map(({ name }) => ({ ...deletes(name), writes: [name] })),
    ...model.collections.map(({ name }) => ({
      ...{ ...deletes(name), name: `${name}.restore`, permissions: [`${name}.restore`] },
      ...{ deletes: [], restores: [name], writes: [name] },
    })),
    ...model.collections.map(({ name }) => ({
      ...{ ...deletes(name), name: `${name}.create`, permissions: [`${name}.create`], deletes: [], creates: [name] },
    })),
    ...model.collections
      .filter(({ mode }) => mode === "normal")
      .map(({ name }) => ({ ...deletes(name), name: `${name}.update`, permissions: [`${name}.update`], deletes: [] })),
    ...model.collections.flatMap(({ name, fields }) =>
      fields.flatMap((field) =>
        (field.type === "state" ? field.transitions : []).map(({ action }) => ({
          ...{ ...deletes(name), name: `${name}.${action}`, permissions: [`${name}.${action}`], deletes: [] },
        })),
      ),
    ),
    ...Object.entries(actions).map(([name, writes]) => ({
      ...{ ...deletes("ticket"), source: "code" as const, name, writes, deletes: writes, permissions: [name] },
    })),
  ];
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(own).map(([name, value]) => ({ file: `access/${name}.ts`, name, value })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const save = savesOf(
    { model, tables, access: outcome.access, catalog, past },
    { remove, restore, giveOut, historyOf },
  );
  let commits = 0;
  const run = <T>(
    bearers: readonly Principal[],
    action: string,
    work: (part: PartAccess, inner: PartAccess) => Promise<T>,
    clock = later,
  ): Promise<T> => {
    commits += 1;
    const id = idOf(from + commits);
    return database.transaction(workspace, async (given) => {
      const { part, end } = save(given, {
        ...{ id, now: clock, newId, action, cause: "request" },
        ...{ caller: "member:1", member: anaId },
      });
      const asked = /\.(?:delete|restore)$/.test(action) && ({ asked: true } as const);
      const answer = await work(
        part({ name: action, by: ana, ...asked }, bearers),
        part({ name: "ticket.inner", by: ana }, bearers),
      );
      await end([]);
      return answer;
    });
  };
  /**
   * What an action gets that names `input` and then `events`. `partOf` begins another part, for others. `tried` is what a try
   * before it did, which came to nothing.
   */
  const telling = async (
    bearers: readonly Principal[],
    { input = [], events }: { readonly input?: readonly NamedRecord[]; readonly events: readonly Emitted[] },
    work: (part: PartAccess, partOf: (others: readonly Principal[]) => PartAccess) => Promise<unknown>,
    tried?: (part: PartAccess) => Promise<unknown>,
  ) => {
    commits += 1;
    const head = { id: idOf(from + commits), now: later, newId, action: "ticket.tell", cause: "request" } as const;
    await database.transaction(workspace, async (given) => {
      const whole = { ...head, caller: "member:1", member: anaId };
      await tried?.(save(given, whole).part({ name: head.action, by: ana }, bearers));
      const own = save(given, whole);
      await own.load(input);
      const partOf = (others: readonly Principal[]) => own.part({ name: head.action, by: ana }, others);
      await work(partOf(bearers), partOf);
      await own.end(events);
    });
  };
  /** `inner` gives what an action has that this one calls. */
  const act = <T>(
    bearers: readonly Principal[],
    action: string,
    work: (data: DataAccess, inner: DataAccess) => Promise<T>,
  ): Promise<T> => run(bearers, action, (part, inner) => work(part.data, inner.data));
  /** Gives the version. `clock` is that of the app. */
  const bringBack = async (bearers: readonly Principal[], collection: string, id: string, clock?: string) =>
    (await run(bearers, `${collection}.restore`, (part) => part.restore(collection, id), clock)).version;
  /** Whatever an action can do, also a transition. */
  const step = <T>(bearers: readonly Principal[], action: string, work: (part: PartAccess) => Promise<T>) =>
    run(bearers, action, (part) => work(part));
  /** What happened to a record, for these and at this time. */
  const look = (bearers: readonly Principal[], collection: string, id: string, clock?: string) =>
    run(bearers, `${collection}.update`, (part) => part.data(collection).history(id), clock);
  return { act, step, telling, restore: bringBack, look };
}

/** `newer` is the model of the tables, if whoever acts is of an older release. */
export async function actingFor(t: TestContext, world: World & { readonly newer?: Model }) {
  const { database, others, tables, ...desk } = await deletingFor(t, world.model, world.newer);
  /** Somebody else changes a record, over a connection of their own. */
  const theirs = (id: string) =>
    others.transaction(acme, ({ build, run }) =>
      run(
        build
          .updateTable("ticket")
          .set(({ eb }) => ({ edit_version: eb("version", "+", 1), version: eb("version", "+", 1), title: "theirs" }))
          .where("workspace_id", "=", acme)
          .where("id", "=", id),
      ),
    );
  return { ...desk, others, tables, theirs, ...releaseOn({ ...world, database, tables }) };
}
