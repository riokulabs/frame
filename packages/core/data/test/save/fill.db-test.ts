// RFC 19 rules 31 to 35 and RFC 24 rule 45: the fill value of a migration, in records that are there.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Json } from "@unpublished/contracts";
import { type Database, DatabaseError, openDatabase, type Session, stored } from "@unpublished/database";
import { fillRecords } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { asked, changingDesk, conflict, ticket } from "./support/changing.ts";
import { acme, birch, idOf, member, model } from "./support/desk.ts";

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

test(`${engine}: only \`version\` rises, the text gets its folded form, and the history has the cause`, async (t) => {
  const { fill, row, foldsOf, everything } = await fillDesk(t);
  const before = await row();
  // Decomposed, as an answer of a person can have it.
  await fill("ticket", "secret", "E\u0301mile", [ticket]);
  assert.deepEqual(await row(), { ...before, secret: "Émile", version: 2 });
  assert.deepEqual(
    (await foldsOf("ticket")).map(({ title, secret }) => ({ title, secret })),
    [{ title: "a", secret: "emile" }],
  );
  const { changes = [], sys_commit = [] } = await everything();
  const [entry] = changes.filter(({ version }) => version === 2);
  assert.deepEqual(
    [entry?.record, entry?.kind, entry?.values],
    [ticket, "update", { "app.fld_secret": [null, "Émile"] }],
  );
  const {
    cause,
    action,
    member: who,
    parts,
    at: filledAt,
  } = (sys_commit as Row[]).find(({ id }) => id === entry?.commit) ?? {};
  assert.deepEqual([cause, action, who, parts], ["migration", "core.migration.fill", null, [{ name: action }]]);
  const inId = Number.parseInt(String(entry?.commit).slice(0, 13).replace("-", ""), 16);
  assert.equal(inId, new Date(String(filledAt)).getTime(), "the time in the ID is that of the database");
});

test(`${engine}: whoever had the record open can still save, and hears of the fill value only if they replace it`, async (t) => {
  const { fill, change } = await fillDesk(t);
  await fill("ticket", "secret", "x", [ticket]);
  await assert.rejects(change({ title: "b" }, { version: 1 }), conflict(2, ["secret"]));
  assert.deepEqual(await change({ title: "b" }, { expectedEditVersion: 1 }), { version: 3 });
});

test(`${engine}: a second time, and for one with a value, for one that is gone or of another workspace, nothing is written`, async (t) => {
  const { fill, add, everything } = await fillDesk(t, { secret: "" });
  await add("ticket", ticket, { title: "b", priority: "low", status: "st_new" }, birch);
  const before = await everything();
  await fill("ticket", "secret", "x", [ticket, idOf(77)]);
  await fill("ticket", "secret", "x", []);
  assert.deepEqual(await everything(), before);
  await fill("ticket", "secret", "x", [ticket], birch);
  const once = await everything();
  assert.notDeepEqual(once, before);
  await fill("ticket", "secret", "x", [ticket], birch);
  assert.deepEqual(await everything(), once);
});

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

test(`${engine}: records that no person could change are filled too`, async (t) => {
  const { fill, add, all } = await fillDesk(t);
  const states = { review: "st_new" };
  await add("claim", idOf(11), { status: "st_shut", ...states });
  await add("claim", idOf(12), { status: "st_newer", ...states });
  await add("event", idOf(13), { label: "a" });
  await fill("claim", "reason", "none", [idOf(11), idOf(12)]);
  await fill("event", "count", 0, [idOf(13)]);
  assert.deepEqual(
    (await all("claim")).map(({ reason, status, version }) => [reason, status, version]),
    [
      ["none", "st_shut", 2],
      ["none", "st_newer", 2],
    ],
  );
  assert.deepEqual(
    (await all("event")).map(({ count, version }) => [count, version]),
    [[0, 2]],
  );
});

test(`${engine}: a first state, and a value of several columns, stand there as if a person had saved them`, async (t) => {
  const { fill, add, all, act, everything } = await fillDesk(t);
  await add("claim", idOf(11), { status: "st_new" });
  await fill("claim", "review", "st_new", [idOf(11)]);
  assert.equal((await all("claim"))[0]?.review, "st_new");

  const values = {
    fee: { amount: "12.5", currency: "EUR" },
    visit: { local: "2026-12-24T10:00:00", zone: "Europe/Berlin" },
    rate: "1.5",
  };
  const writes = { bearers: [member("writer")], head: { action: "sample.create" }, part: { name: "sample.create" } };
  await act(writes, ({ create }) => create({ id: idOf(21), ...values }, "sample"));
  await add("sample", idOf(22));
  for (const [name, value] of Object.entries(values)) {
    await fill("sample", name, value, [idOf(22)]);
  }
  const shown = (rows: Row[]) =>
    rows.map(({ id, version, created_at, created_by, updated_at, updated_by, ...rest }) => rest);
  const [saved, filled] = shown(await all("sample"));
  assert.deepEqual(filled, saved);
  const amounts = ((await everything()).changes ?? []).flatMap(({ values: all = {} }) => all["app.fld_fee"] ?? []);
  assert.deepEqual(amounts[1], amounts[3]);
});

test(`${engine}: when one record is refused, none of the batch has anything, neither its value nor an entry`, async (t) => {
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
  await assert.rejects(fill("ticket", "secret", "x", ids, acme, { ...database, transaction: refusing }), DatabaseError);
  assert.equal(writes, 1);
  assert.deepEqual(await everything(), before);
});

test(`${engine}: 1,000 records are one batch, each with its own entry`, async (t) => {
  const { fill, database, change } = await fillDesk(t);
  const ids = Array.from({ length: 1000 }, (_, index) => idOf(2000 + index));
  await database.transaction(acme, ({ build, run }) => {
    const own = { workspace_id: acme, version: 1, edit_version: 1, created_at: at, updated_at: at };
    const rows = ids.map((id) => ({ ...own, id, title: "b", priority: "low", status: "st_new" }));
    return run(build.insertInto("ticket").values(rows));
  });
  await fill("ticket", "secret", "x", ids);
  const [records, entries, commits] = await database.read(acme, async ({ build, rows }) => {
    const count = async (table: string) => {
      const query = build.selectFrom(table).select(({ fn }) => fn.countAll().as("count"));
      const [row] = await rows(query.where("workspace_id", "=", acme), { count: "integer" });
      return Number(row?.count);
    };
    return [await count("ticket"), await count("sys_change_values"), await count("sys_commit")];
  });
  assert.deepEqual([records, entries, commits], [1001, 1001, 2]);
  await change({ title: "c" }, { version: 1 }, asked());
});
