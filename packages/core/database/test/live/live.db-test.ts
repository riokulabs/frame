// What was saved in several companies since a moment, from the history alone.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openDatabase } from "../../src/connect/connect.ts";
import { changesSince, type SavedChange } from "../../src/live/live.ts";
import { expand } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, outcomeOf } from "../support/history.ts";
import { idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const never = new AbortController().signal;
const company = (number: number) => idOf(700 + number);
const now = new Date();

/** The ID of a commit that was made then. */
function commitAt(moment: number, number: number): string {
  const time = moment.toString(16).padStart(12, "0");
  return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${String(number).padStart(12, "0")}`;
}

interface Written {
  readonly company: number;
  readonly record: number;
  readonly version?: number;
  /** When the ID of its commit was made, and when its action began. */
  readonly saved?: number;
  readonly began?: number;
  /** Those with the same number have one commit. Without it, each has its own. */
  readonly commit?: number;
  readonly kind?: string;
  readonly fields?: string;
}

async function prepare(t: TestContext, engine: Engine) {
  const closing: { close(signal?: AbortSignal): Promise<void> }[] = [];
  // Before the database is removed, which nobody may use then.
  t.after(() => Promise.all(closing.map((one) => one.close(AbortSignal.timeout(2000)))));
  const options = await emptyDatabase(t, engine);
  const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
  await outcomeOf(expand({ database: options, history }));
  const database = await openDatabase({ ...options, max: 1 });
  closing.push(database);
  const quote = engine === "postgres" ? '"' : "`";
  const text = (moment: number) =>
    `'${new Date(moment)
      .toISOString()
      .replace("T", " ")
      .replace("Z", engine === "postgres" ? "+00" : "")}'`;
  return {
    database,
    async write(...all: readonly Written[]) {
      const rows = all.map(({ company: one, record, version = 1, saved = now.getTime(), ...more }) => {
        const { began = saved, commit = record, kind = "update", fields = '{"app.fld_a": "sha256:0"}' } = more;
        const ids = [company(one), idOf(record), commitAt(saved, commit)].map((id) => `'${id}'`);
        return `(${ids.join(", ")}, ${version}, ${text(began)}, 0, 'app.col_ticket', '${kind}', '${fields}')`;
      });
      for (let from = 0; from < rows.length; from += 500) {
        await askServer(
          options,
          `INSERT INTO sys_change (workspace_id, record, ${quote}commit${quote}, version, at, part, collection, kind, fields)
           VALUES ${rows.slice(from, from + 500).join(", ")}`,
        );
      }
    },
    since: (moment: number, ...companies: readonly number[]) =>
      changesSince(database, { workspaceIds: companies.map(company), since: new Date(moment), now }, never),
  };
}
const placeOf = ({ workspaceId, record, version }: SavedChange) => `${workspaceId} ${record} ${version}`;

for (const engine of engines) {
  test(`${engine}: (S) it finds what was saved since then in these companies, and says nothing of the others`, async (t) => {
    const { write, since } = await prepare(t, engine);
    const start = now.getTime() - 10_000;
    await write(
      { company: 1, record: 1, saved: start - 1 },
      { company: 1, record: 2, saved: start, version: 4, fields: '{"app.fld_a": "sha256:0", "app.fld_b": "sha256:1"}' },
      { company: 2, record: 3, kind: "delete", fields: "{}" },
      { company: 3, record: 4 },
    );
    const same = { collection: "app.col_ticket" };
    assert.deepEqual(await since(start, 1, 2), [
      {
        workspaceId: company(1),
        commit: commitAt(start, 2),
        savedAt: start,
        record: idOf(2),
        version: 4,
        ...same,
        kind: "update",
        fields: ["app.fld_a", "app.fld_b"],
      },
      {
        workspaceId: company(2),
        commit: commitAt(now.getTime(), 3),
        savedAt: now.getTime(),
        record: idOf(3),
        version: 1,
        ...same,
        kind: "delete",
        fields: [],
      },
    ]);
  });

  test(`${engine}: a change whose action began in the month before is found`, async (t) => {
    const { write, since } = await prepare(t, engine);
    const month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth());
    await write({ company: 1, record: 1, saved: month + 3000, began: month - 1000 });
    assert.deepEqual((await since(month + 2000, 1)).map(placeOf), [`${company(1)} ${idOf(1)} 1`]);
  });

  test(`${engine}: one save with more changes than one statement gives comes as a whole`, async (t) => {
    const { write, since } = await prepare(t, engine);
    const all = Array.from({ length: 2500 }, (_, at) => ({ company: 1, record: 1 + at, commit: 1 }));
    await write(...all);
    const found = await since(now.getTime(), 1, 2);
    assert.deepEqual(found.map(({ record }) => record).toSorted(), all.map(({ record }) => idOf(record)).toSorted());
  });

  test(`${engine}: 2,500 changes come once each, whichever company has them`, async (t) => {
    const { write, since } = await prepare(t, engine);
    const saved = now.getTime();
    // One company has more than a page, others have some, and most have none. Record 7 changes twice in one commit.
    const all = Array.from({ length: 2500 }, (_, at) => ({ company: at < 1300 ? 15 : at % 30, record: 1 + at, saved }));
    const twice = { company: 15, record: 7, saved, version: 2 };
    await write(...all, twice);
    const found = await since(saved, ...Array.from({ length: 40 }, (_, at) => at));
    const places = [...all, twice].map(
      (one) => `${company(one.company)} ${idOf(one.record)} ${"version" in one ? one.version : 1}`,
    );
    assert.deepEqual(found.map(placeOf).toSorted(), places.toSorted());
  });
}
