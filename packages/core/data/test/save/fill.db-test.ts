// RFC 19 rules 31 to 35 and RFC 24 rule 45: the fill value of a migration, in records that are there.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Json } from "@unpublished/contracts";
import { type Database, DatabaseError, openDatabase, type Session, stored } from "@unpublished/database";
import { fillRecords } from "../../src/save/save.ts";
import { engine, onceOf } from "../support/database.ts";
import { changingDesk, ticket } from "./support/changing.ts";
import { acme, birch, idOf, model } from "./support/desk.ts";

const once = onceOf(test);

const app = (id: string) => ({ owner: "app", id });
type Row = Record<string, unknown>;
const at = stored("datetime", "2026-12-01T00:00:00Z");

/** One ticket, that Ana made. */
async function fillDesk(t: TestContext, first: object = {}) {
  const desk = await changingDesk(t, first);
  const { database, tables, everything } = desk;
  const fill = (
    collection: string,
    field: string,
    value: Json,
    ids: readonly string[],
    workspaceId = acme,
    through: Database = database,
  ) =>
    fillRecords(
      { database: through, model, tables },
      { ...{ workspaceId, value, ids }, collection: app(`col_${collection}`), field: app(`fld_${field}`) },
    );
  /** A row as the older release left it, without its folded forms. */
  const add = (table: string, id: string, values: Row = {}, workspace = acme) =>
    database.transaction(workspace, ({ build, run }) => {
      const times = { created_at: at, updated_at: at };
      const own = { workspace_id: workspace, id, version: 1, edit_version: 1, ...times };
      return run(build.insertInto(table).values({ ...own, ...values }));
    });
  const all = async (table: string) => ((await everything())[table] ?? []) as Row[];
  const foldsOf = async (table: string) => {
    const name = tables.find((one) => one.folds !== undefined && one.name.includes(`_${table}_`))?.name ?? "";
    return all(name);
  };
  return { ...desk, fill, add, all, foldsOf };
}

once(
  `${engine}: a second time, and for one with a value, for one that is gone or of another workspace, nothing is written`,
  async (t) => {
    const { fill, add, everything } = await fillDesk(t, { secret: "" });
    await add("ticket", ticket, { title: "b", priority: "low", status: "st_new" }, birch);
    const before = await everything();
    await fill("ticket", "secret", "x", [ticket, idOf(77)]);
    await fill("ticket", "secret", "x", []);
    assert.deepEqual(await everything(), before);
    await fill("ticket", "secret", "x", [ticket], birch);
    const filled = await everything();
    assert.notDeepEqual(filled, before);
    await fill("ticket", "secret", "x", [ticket], birch);
    assert.deepEqual(await everything(), filled);
  },
);

test(`${engine}: what the older release saves while the fill waits for the record stays`, async (t) => {
  const { fill, add, all, options } = await fillDesk(t);
  await add("ticket", idOf(2), { title: "b", priority: "low", status: "st_new" });
  const older = await openDatabase(options);
  t.after(() => older.close(AbortSignal.timeout(2000)));
  let filling: Promise<void> | undefined;
  await older.transaction(acme, async ({ build, run }) => {
    const change = build.updateTable("ticket").set({ secret: "mine", version: 2, edit_version: 2 });
    await run(change.where("workspace_id", "=", acme).where("id", "=", ticket));
    filling = fill("ticket", "secret", "x", [ticket, idOf(2)]);
    await sleep(200);
  });
  await filling;
  assert.deepEqual(
    (await all("ticket")).map(({ secret, version, edit_version }) => [secret, version, edit_version]),
    [
      ["mine", 2, 2],
      ["x", 2, 1],
    ],
  );
});

once(
  `${engine}: when one record is refused, none of the batch has anything, neither its value nor an entry`,
  async (t) => {
    const { fill, add, everything, database } = await fillDesk(t);
    const ids = [ticket, idOf(2), idOf(3)];
    for (const id of ids.slice(1)) {
      await add("ticket", id, { title: "b", priority: "low", status: "st_new" });
    }
    // The last write of all has the values of all three. It is sent twice, and the history has a place for each of them once.
    let writes = 0;
    const refusing: Database["transaction"] = (workspace, work, options) =>
      database.transaction(
        workspace,
        (session) => {
          const run: Session["run"] = async (query) => {
            const isLast = query.compile().sql.includes("sys_change_values");
            writes += isLast ? 1 : 0;
            return isLast ? session.run(query).then(() => session.run(query)) : session.run(query);
          };
          return work({ ...session, run });
        },
        options,
      );
    const before = await everything();
    await assert.rejects(
      fill("ticket", "secret", "x", ids, acme, { ...database, transaction: refusing }),
      DatabaseError,
    );
    assert.equal(writes, 1);
    assert.deepEqual(await everything(), before);
  },
);
