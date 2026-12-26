// Texts that begin with others, in a table that is large enough for its index. With the index, MariaDB looks for `like 'b%'`
// only up to U+FFFF, and so it left out "b" with an emoji behind it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Plain, plainOf } from "@unpublished/conditions";
import type { Field } from "@unpublished/schema";
import { readCondition } from "@unpublished/schema";
import { conditionOn } from "../../src/conditions/conditions.ts";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, stored } from "../../src/transaction/transaction.ts";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { acme } from "../support/ties.ts";

const free = { required: false, unique: false } as const;
const text = (name: string): Field => ({ ...app(`fld_${name}`), name, type: "string", max: 100, ...free });
const [shelf, book] = [app("col_shelf"), app("col_book")];
const model = modelOf(
  collection(shelf, "shelf", [text("place")], { pointedAtBy: [{ collection: book, field: app("fld_shelf") }] }),
  collection(
    book,
    "book",
    [
      // The same text stands in both, and only the first has an index.
      ...[text("name"), text("plain")],
      {
        ...{ ...app("fld_shelf"), name: "shelf", type: "relation", target: shelf, global: false, onDelete: "restrict" },
        ...free,
      },
    ],
    { indexes: [[{ field: app("fld_name") }, { field: app("fld_shelf") }]] },
  ),
);

/** In the order of their characters. Each stands in one book, on a shelf of its own. */
const texts = [
  ...["a%", "a%\u{1f600}", "a-\u{1f600}", "a\\\u{1f600}", "a_\u{1f600}", "aa\u{1f600}"],
  ...[
    "b",
    "b ",
    "bc",
    "b\ud7ff",
    "b\ue000",
    "b\uffff",
    "b\uffff\u{1f600}",
    "b\u{1f600}",
    "b\u{10ffff}",
    "c",
    "c\u{1f600}",
  ],
  ...[
    "\ud7ff\u{1f600}",
    "\ue000",
    "\u{1f600}",
    "\u{1f600}\u{10ffff}",
    "\u{1f601}",
    "\u{10ffff}",
    "\u{10ffff}\u{10ffff}",
  ],
];
const ofB = ["b", "b ", "bc", "b\ud7ff", "b\ue000", "b\uffff", "b\uffff\u{1f600}", "b\u{1f600}", "b\u{10ffff}"];
const cases: readonly (readonly [beginning: string, found: readonly string[]])[] = [
  ["b", ofB],
  ["b\uffff", ["b\uffff", "b\uffff\u{1f600}"]],
  ["b\u{1f600}", ["b\u{1f600}"]],
  ["b\u{10ffff}", ["b\u{10ffff}"]],
  ["\ud7ff", ["\ud7ff\u{1f600}"]],
  ["\u{1f600}", ["\u{1f600}", "\u{1f600}\u{10ffff}"]],
  ["\u{10ffff}", ["\u{10ffff}", "\u{10ffff}\u{10ffff}"]],
  ["a%", ["a%", "a%\u{1f600}"]],
  ["a_", ["a_\u{1f600}"]],
  ["a\\", ["a\\\u{1f600}"]],
  ["d", []],
];
const idOf = (kind: 1 | 2, number: number) => `019b0000-0000-7000-8000-${kind}${String(number).padStart(11, "0")}`;
const more = 5_000;

async function desk(t: TestContext, engine: Engine) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
  const built = tablesOf(engine, model);
  assert.ok(built.ok, JSON.stringify(built));
  const { tables } = built;
  const tableOf = (id: string, isFolded = false) => {
    const table = tables.find(({ collection: one, folds }) => one.id === id && (folds !== undefined) === isFolded);
    assert.ok(table);
    return table;
  };
  const [shelves, books, folded] = [tableOf(shelf.id), tableOf(book.id), tableOf(book.id, true)];
  await pool.use(async ({ query }) => {
    for (const statement of createStatements(engine, tables)) {
      await query(statement, []);
    }
  });
  const { transaction, read } = callsOf(engine, pool);
  const now = stored("datetime", "2026-12-26T10:00:00Z");
  const always = { workspace_id: acme, version: 1, edit_version: 1, created_at: now, updated_at: now };
  await transaction(acme, async ({ run, build }) => {
    const all = [...texts, ...Array.from({ length: more }, (_, number) => `n${number}`)];
    for (let from = 0; from < all.length; from += 500) {
      const some = all.slice(from, from + 500).map((name, index) => ({ name, number: from + index }));
      const rows = some.map(({ name, number }) => ({
        ...{ ...always, id: idOf(2, number), name, plain: name },
        shelf_id: idOf(1, number),
      }));
      await run(build.insertInto("shelf").values(some.map(({ number }) => ({ ...always, id: idOf(1, number) }))));
      await run(build.insertInto("book").values(rows));
      // Without capital letters, so "B" finds what begins with "b".
      const folds = some.map(({ name, number }) => ({ workspace_id: acme, id: idOf(2, number), name, plain: name }));
      await run(build.insertInto(folded.name).values(folds));
    }
  });
  await pool.use(async ({ query }) => {
    for (const { name } of [shelves, books, folded]) {
      await query(engine === "postgres" ? `ANALYZE "${name}"` : `ANALYZE TABLE \`${name}\``, []);
    }
  });
  const queryOf = ({ build, workspaceId }: Session, name: "book" | "shelf", plain: Plain) =>
    build
      .selectFrom(`${name} as t`)
      .select("t.id")
      .where("t.workspace_id", "=", workspaceId)
      .where(conditionOn({ tables, collection: app(`col_${name}`), name: "t" }, plain))
      .orderBy("t.id");
  /** The texts of the books that fit, or of those on the shelves that fit. */
  const find = (name: "book" | "shelf", plain: Plain) =>
    read(acme, async (session) => {
      const found = await session.rows(queryOf(session, name, plain), { id: "id" });
      return found.flatMap(({ id }) => texts[Number(String(id).slice(-11))] ?? []);
    });
  const planOf = (plain: Plain) =>
    read(acme, async (session) => {
      const { sql, parameters } = queryOf(session, "book", plain).compile();
      return { sql, parameters };
    }).then(({ sql, parameters }) =>
      pool.use(async ({ query }) => {
        const { rows } = await query(`EXPLAIN ${sql}`, parameters as string[]);
        return rows.map((row) => Object.values(row).join(" ")).join("\n");
      }),
    );
  const indexOf = (table: typeof books) => table.keys.find(({ kind }) => kind === "ix")?.name ?? "";
  const close = () => pool.close(AbortSignal.timeout(2000));
  return { find, planOf, indexes: { name: indexOf(books), folded: indexOf(folded) }, [Symbol.asyncDispose]: close };
}

const comparison = (op: "startsWith" | "istartsWith", field: string, value: string) =>
  ({ field: app(`fld_${field}`), form: "text", op, value }) as const;
const filter = (condition: Parameters<typeof plainOf>[0]["condition"]) =>
  plainOf({ kind: "filter", condition }, () => ({ and: [] }));

for (const engine of engines) {
  test(`${engine}: (S) a text is found by its beginning whatever character follows, with an index and without one`, async (t) => {
    await using open = await desk(t, engine);
    const { find, planOf, indexes } = open;
    for (const [beginning, found] of cases) {
      for (const [op, field, value] of [
        ["startsWith", "name", beginning],
        ["startsWith", "plain", beginning],
        ["istartsWith", "name", beginning.toUpperCase()],
      ] as const) {
        const condition = comparison(op, field, value);
        const about = `${op} ${JSON.stringify(value)} in ${field}`;
        assert.deepEqual(await find("book", filter(condition)), found, about);
        const rest = texts.filter((one) => !found.includes(one));
        assert.deepEqual(await find("book", filter({ not: condition })), rest, `not ${about}`);
      }
    }
    // The database still reads only that part of the index, also for the last character that there is.
    const part = engine === "postgres" ? /Index Cond: .*name/u : / range /u;
    for (const beginning of ["b", "\u{10ffff}"]) {
      for (const [op, index] of [
        ["startsWith", indexes.name],
        ["istartsWith", indexes.folded],
      ] as const) {
        const plan = await planOf(filter(comparison(op, "name", beginning)));
        assert.ok(plan.includes(index) && part.test(plan), `${op} ${JSON.stringify(beginning)}\n${plan}`);
      }
    }
  });

  test(`${engine}: (S) a rule for shelves without a book that begins so closes each shelf that has one`, async (t) => {
    await using open = await desk(t, engine);
    for (const [value, closed] of cases) {
      const rule = { relation: "book.shelf", none: { field: "name", op: "startsWith", value } };
      const read = readCondition(model, shelf, rule, { kind: "access" });
      assert.ok(read.ok, JSON.stringify(read));
      const others = texts.filter((one) => !closed.includes(one));
      const plain = plainOf(read.checked, () => ({ and: [] }));
      assert.deepEqual(await open.find("shelf", plain), others, `none with ${JSON.stringify(value)}`);
    }
  });
}
