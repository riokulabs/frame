// The declared length of a table's columns (RFC 17 rule 27). The servers themselves are asked in longest-row.db-test.ts.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashOfMigration } from "../../src/plan/migration.ts";
import { planMigration } from "../../src/plan/plan.ts";
import { tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { realModel } from "../fixtures/real-model.ts";
import { type Counts, wideCollection } from "../support/wide-collection.ts";

const problemsOf = (engine: "postgres" | "mariadb", counts: Counts) => {
  const outcome = tablesOf(engine, modelOf(wideCollection(counts)));
  return outcome.ok ? [] : outcome.problems;
};
const tooLong = (length: number) => ({
  code: "database.row_too_large",
  message:
    `The columns of wide are ${length} bytes long, and those of a table at most 65535. ` +
    'A string counts 258, 514, 1026 or 2050, by its "max", and a text 11.',
  where: [{ place: "wide: fields" }],
  fix: 'Give strings a smaller "max", make long ones a text, or move fields to a collection of their own.',
});

test("RFC 17 rule 27: the columns of a table are at most 65,535 bytes long, on both servers", () => {
  // The columns that every collection has count 192.
  const fitting: Counts[] = [
    { string: 31 },
    { string: 31, text: 160 }, // 65,502
    { string: 31, enum: 6, boolean: 10 }, // 65,530
  ];
  const refused: [counts: Counts, length: number][] = [
    [{ string: 32 }, 65_792],
    [{ string: 31, enum: 7 }, 65_548],
    [{ string: 31, state: 7 }, 65_548],
    [{ string: 31, zonedDatetime: 7 }, 65_660],
    [{ string: 31, enum: 6, boolean: 9, text: 3 }, 65_539],
  ];
  for (const engine of ["postgres", "mariadb"] as const) {
    for (const counts of fitting) {
      assert.deepEqual(problemsOf(engine, counts), [], JSON.stringify(counts));
    }
    for (const [counts, length] of refused) {
      assert.deepEqual(problemsOf(engine, counts), [tooLong(length)], JSON.stringify(counts));
    }
  }
});

test("RFC 17 rule 27: a table that weighs too much and is too long hears both", () => {
  const [weight, length, ...others] = problemsOf("mariadb", { string: 193 });
  assert.match(weight?.message ?? "", /^The fields of wide weigh 7913,/);
  assert.deepEqual([length, others], [tooLong(395_842), []]);
});

test("RFC 17 rule 27: a migration that adds one string too many is refused, and no file is written", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "longest-row-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const stringsOf = (string: number) => realModel(wideCollection({ string }));
  const first = await planMigration(folder, stringsOf(31), {});
  assert.ok(first.ok && first.migration, JSON.stringify(first));
  const hash = hashOfMigration(first.migration);
  await writeFile(join(folder, "migrations/20261223103000-first.json"), JSON.stringify({ ...first.migration, hash }));
  await rm(join(folder, "migrations/next.json"));

  const second = await planMigration(folder, stringsOf(32), {});
  assert.deepEqual(second, { ok: false, problems: [{ ...tooLong(65_792), code: "migration.too_large" }] });
  assert.deepEqual(await readdir(join(folder, "migrations")), ["20261223103000-first.json"]);
});
