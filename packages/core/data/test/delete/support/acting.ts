// A database with any model, in which an action deletes with the rights of a test.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import type { DataAccess } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { remove } from "../../../src/delete/delete.ts";
import { restore } from "../../../src/restore/restore.ts";
import { savesOf } from "../../../src/save/save.ts";
import { acme, ana, anaId, idOf } from "../../save/support/desk.ts";
import { deletes, deletingFor, later } from "./deleting.ts";

interface World {
  readonly model: Model;
  /** The roles and the restrictions, by the name of each. */
  readonly own: Readonly<Record<string, unknown>>;
  /** What each action from code has under `writes`. */
  readonly actions?: Readonly<Record<string, readonly string[]>>;
}

export async function actingFor(t: TestContext, { model, own, actions = {} }: World) {
  const { database, others, tables, ...desk } = await deletingFor(t, model);
  const catalog = [
    ...model.collections.map(({ name }) => ({ ...deletes(name), writes: [name] })),
    ...model.collections
      .filter(({ mode }) => mode === "normal")
      .map(({ name }) => ({ ...deletes(name), name: `${name}.update`, permissions: [`${name}.update`], deletes: [] })),
    ...Object.entries(actions).map(([name, writes]) => ({
      ...{ ...deletes("ticket"), source: "code" as const, name, writes, permissions: [name] },
    })),
  ];
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(own).map(([name, value]) => ({ file: `access/${name}.ts`, name, value })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const save = savesOf({ model, tables, access: outcome.access, catalog }, { remove, restore });
  let commits = 0;
  /** `inner` gives what an action has that this one calls. */
  const act = <T>(
    bearers: readonly Principal[],
    action: string,
    work: (data: DataAccess, inner: DataAccess) => Promise<T>,
  ): Promise<T> => {
    commits += 1;
    const id = idOf(700_000 + commits);
    return database.transaction(acme, async (session) => {
      const { part, end } = save(session, {
        ...{ id, now: later, newId: () => assert.fail("No ID is needed."), action, cause: "request" },
        ...{ caller: "member:1", member: anaId },
      });
      const asked = action.endsWith(".delete") && ({ asked: true } as const);
      const answer = await work(
        part({ name: action, by: ana, ...asked }, bearers).data,
        part({ name: "ticket.inner", by: ana }, bearers).data,
      );
      await end([]);
      return answer;
    });
  };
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
  return { ...desk, act, theirs };
}
