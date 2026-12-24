// Texts that are compared without capital letters and accents, by the row with their folded forms (RFC 28).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type CheckedCondition, type FoldedOperator, plainOf } from "@unpublished/conditions";
import { conditionOn } from "../../src/conditions/conditions.ts";
import { openPool } from "../../src/connect/connect.ts";
import { callsOf, stored } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { acme, birch } from "../support/ties.ts";
import { col, fill, fld, idOf, tablesFor } from "../support/worlds.ts";

/** What stands in the record, and in its row of folded forms, by hand. The last one has no such row. */
const texts: readonly (readonly [text: string | null, folded: string | null] | readonly [text: string])[] = [
  ["M\u00fcller", "muller"],
  ["MULLER", "muller"],
  ["Stra\u00dfe", "stra\u00dfe"],
  ["STRASSE", "strasse"],
  ["\u0130stanbul", "istanbul"],
  ["100%", "100%"],
  ["A_b", "a_b"],
  ["a\\B", "a\\b"],
  [null, null],
  ["\u0301", ""],
  ["M\u00fcller"],
];
const everyone = texts.map((_, index) => index);

for (const engine of engines) {
  test(`${engine}: RFC 28 rules 16, 18 and 26: a search finds the record by its folded form`, async (t) => {
    const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
    try {
      const empty = { customer: [], ticket: [], task: [] };
      await fill(engine, pool, { [acme]: empty });
      const { transaction, read } = callsOf(engine, pool);
      const tables = tablesFor(engine);
      const [records = "", folds = ""] = tables
        .filter(({ collection: { id } }) => id === "col_customer")
        .map(({ name }) => name);
      const now = stored("datetime", "2026-12-23T10:00:00Z");
      const always = { version: 1, edit_version: 1, created_at: now, updated_at: now };
      const save = (workspace: string, all: typeof texts) =>
        transaction(workspace, async ({ run, build }) => {
          for (const [index, [name, ...folded]] of all.entries()) {
            const own = { workspace_id: workspace, id: idOf("customer", index) };
            await run(build.insertInto(records).values({ ...own, ...always, name }));
            if (folded.length > 0) {
              await run(build.insertInto(folds).values({ ...own, name: folded[0] ?? null }));
            }
          }
        });
      await save(acme, texts);
      // The same IDs there, and each text is the one that is looked for first.
      await save(birch, Array(texts.length).fill(["M\u00fcller", "muller"]));
      const find = (condition: CheckedCondition) =>
        read(acme, async ({ rows, build, workspaceId }) => {
          const at = { tables, collection: col("customer"), name: "t" };
          const plain = plainOf({ kind: "filter", condition }, () => ({ and: [] }));
          const query = build.selectFrom(`${records} as t`).select("t.id").where("t.workspace_id", "=", workspaceId);
          const found = await rows(query.where(conditionOn(at, plain)).orderBy("t.id"), { id: "id" });
          return found.map(({ id }) => everyone.find((index) => idOf("customer", index) === id));
        });
      const cases: [op: FoldedOperator, value: string, found: number[]][] = [
        ["ieq", "muller", [0, 1]],
        ["ieq", "MU\u0308LLER", [0, 1]],
        ["ieq", "strasse", [3]],
        ["ieq", "", [9]],
        ["icontains", "\u00df", [2]],
        ["icontains", "%", [5]],
        ["icontains", "\\", [7]],
        ["icontains", "\u00dc", [0, 1, 4]],
        ["istartsWith", "I", [4]],
        ["istartsWith", "a_", [6]],
        ["istartsWith", "_", []],
      ];
      for (const [op, value, found] of cases) {
        const condition = { field: fld("name"), form: "text", op, value } as const;
        assert.deepEqual(await find(condition), found, `${op} ${value}`);
        // Also the one without a row, whose texts count as empty.
        const others = everyone.filter((index) => !found.includes(index));
        assert.deepEqual(await find({ not: condition }), others, `not ${op} ${value}`);
      }
      // The exact comparisons go by the record, whatever row it has.
      const exact = { field: fld("name"), form: "text", op: "eq", value: "M\u00fcller" } as const;
      assert.deepEqual(await find(exact), [0, 10]);
      assert.deepEqual(await find({ field: fld("name"), form: "text", op: "isEmpty" }), [8]);
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
