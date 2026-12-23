import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const integer = (name: string, required: boolean): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "integer", required, unique: false },
});
const parcel = collection(app("col_parcel"), "parcel", [integer("weight", true), integer("shelf", false)], {
  indexes: [[{ field: app("fld_weight") }], [{ field: app("fld_shelf") }]],
});

/** So many that both servers choose the index. The number `n` stands in the ID, and every fourth one has no shelf. */
const records = 20_000;
const idOf: Record<Engine, string> = {
  postgres: "('019b0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid",
  mariadb: "CONCAT('019b0000-0000-7000-8000-', LPAD(n, 12, '0'))",
};
const numbers: Record<Engine, string> = {
  postgres: `generate_series(1, ${records}) AS s (n)`,
  mariadb: `(SELECT seq AS n FROM seq_1_to_${records}) AS s`,
};
const fill = (engine: Engine) =>
  `INSERT INTO parcel (workspace_id, id, version, edit_version, created_at, updated_at, weight, shelf)
   SELECT '${acme}', ${idOf[engine]}, 1, 1, '2026-01-01', '2026-01-01', ${records} - n, CASE WHEN n % 4 = 0 THEN NULL ELSE n END
   FROM ${numbers[engine]}`;

type Direction = "ASC" | "DESC";
const placeOf: Record<Direction, string> = { ASC: " NULLS FIRST", DESC: " NULLS LAST" };

/** `after` is a part of the condition. MariaDB cannot name the place of empty values, which is always the lowest. */
function listBy(engine: Engine, column: string, direction: Direction, after = "", place = placeOf[direction]) {
  const named = engine === "postgres" ? place : "";
  return `SELECT id, ${column} AS value FROM parcel WHERE workspace_id = '${acme}'${after}
    ORDER BY ${column} ${direction}${named}, id ${direction} LIMIT 3`;
}

/** The numbers and values that each gives, as text, because the drivers give whole numbers in different ways. */
const lists = (engine: Engine): readonly (readonly [string, string])[] => {
  const last = `'019b0000-0000-7000-8000-${String(records - 8).padStart(12, "0")}'`;
  return [
    [listBy(engine, "weight", "ASC"), "20000:0 19999:1 19998:2"],
    [listBy(engine, "weight", "DESC"), "1:19999 2:19998 3:19997"],
    // Empty values are the lowest: first going up, and last going down.
    [listBy(engine, "shelf", "ASC"), "4:null 8:null 12:null"],
    [listBy(engine, "shelf", "DESC"), "19999:19999 19998:19998 19997:19997"],
    // Around a mark among the empty ones (RFC 27 rule 22), and the other half.
    [listBy(engine, "shelf", "ASC", ` AND shelf IS NULL AND id > ${last}`), "19996:null 20000:null"],
    [listBy(engine, "shelf", "DESC", ` AND shelf IS NULL AND id < ${last}`), "19988:null 19984:null 19980:null"],
    [listBy(engine, "shelf", "ASC", " AND shelf IS NOT NULL"), "1:1 2:2 3:3"],
    [listBy(engine, "shelf", "DESC", " AND shelf < 3"), "2:2 1:1"],
  ];
};
/** These have to sort. Otherwise nothing would show that the servers ever do. */
const sorted = (engine: Engine) => [
  listBy(engine, "version", "ASC"),
  ...(engine === "postgres" ? ["weight", "shelf"].map((column) => listBy(engine, column, "ASC", "", "")) : []),
];

for (const engine of engines) {
  test(`${engine}: RFC 17 rule 16: a list by a field reads its index, and sorts nothing`, async (t) => {
    const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
    const ask = (text: string) => pool.use(async ({ query }) => (await query(text, [])).rows);
    const plan = async (list: string) =>
      (await ask(`EXPLAIN ${list}`)).map((row) => Object.values(row).join(" ")).join("\n");
    try {
      const built = tablesOf(engine, modelOf(parcel));
      assert.ok(built.ok);
      const count = engine === "postgres" ? "ANALYZE parcel" : "ANALYZE TABLE parcel";
      for (const statement of [...createStatements(engine, built.tables), fill(engine), count]) {
        await ask(statement);
      }
      for (const [list, expected] of lists(engine)) {
        const found = (await ask(list)).map(({ id, value }) => `${Number(String(id).slice(-12))}:${value}`);
        assert.equal(found.join(" "), expected, list);
        assert.doesNotMatch(await plan(list), /Sort|filesort/, list);
      }
      for (const list of sorted(engine)) {
        assert.match(await plan(list), /Sort|filesort/, list);
      }
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
