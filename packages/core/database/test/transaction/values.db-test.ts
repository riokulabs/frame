import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { type Form, forms, storedAs as given, same, types } from "../support/edges.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const shape = { n: "integer" } as const;

/** What comes back in another way than it was given. */
const changed: readonly [Form, unknown, unknown][] = [
  ["integer", -0, 0],
  ["float", -0, 0],
  ["decimal", "7", "7.00"],
  ["datetime", "2026-12-22T10:00:00Z", "2026-12-22T10:00:00.000Z"],
];

async function desk(t: TestContext, engine: Engine) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
  const columns = forms.map((form) => `v_${form.toLowerCase()} ${types[form][engine]}`);
  await pool.use((connection) =>
    connection.query(`CREATE TABLE edge (workspace_id uuid, n bigint, ${columns.join(", ")})`, []),
  );
  // Also when the test fails. Otherwise its connection would keep the process alive.
  return { pool, ...callsOf(engine, pool), [Symbol.asyncDispose]: () => pool.close(AbortSignal.timeout(2000)) };
}
const columnOf = (form: Form) => `v_${form.toLowerCase()}`;
const add = (session: Session, n: number, form: Form, value: unknown) =>
  session.run(session.build.insertInto("edge").values({ workspace_id: acme, n, [columnOf(form)]: given(form, value) }));
const empty = (session: Session) => session.run(session.build.deleteFrom("edge").where("workspace_id", "=", acme));
const readAll = async (session: Session, form: Form) => {
  const query = session.build
    .selectFrom("edge")
    .select(["n", columnOf(form)])
    .where("workspace_id", "=", acme)
    .orderBy("n");
  const all: Record<string, Form> = { ...shape, [columnOf(form)]: form };
  return (await session.rows(query, all)).map((row) => row[columnOf(form)]);
};

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 38, 39 and 41: each value comes back in its form, also at the edges`, async (t) => {
    await using db = await desk(t, engine);
    const { transaction } = db;
    for (const form of forms) {
      const rows = [
        ...same[form].map((value) => [value, value]),
        ...changed.filter(([of]) => of === form).map(([, value, back]) => [value, back]),
        [null, null],
      ];
      const found = await transaction(acme, async (session) => {
        await empty(session);
        for (const [n, [value]] of rows.entries()) {
          await add(session, n, form, value);
        }
        return readAll(session, form);
      });
      assert.deepEqual(
        found,
        rows.map(([, back]) => back),
        form,
      );
    }
  });

  test(`${engine}: RFC 16 rules 38 and 40: a value is found again, and it alone`, async (t) => {
    await using db = await desk(t, engine);
    const { transaction } = db;
    // Nobody looks for a whole JSON value.
    for (const form of forms.filter((one) => one !== "json")) {
      await transaction(acme, async (session) => {
        await empty(session);
        for (const [n, value] of same[form].entries()) {
          await add(session, n, form, value);
        }
        for (const [n, value] of same[form].entries()) {
          const query = session.build
            .selectFrom("edge")
            .select("n")
            .where("workspace_id", "=", acme)
            .where(columnOf(form), "=", given(form, value));
          assert.deepEqual(await session.rows(query, shape), [{ n }], `${form} ${JSON.stringify(value)}`);
        }
      });
    }
  });

  test(`${engine}: RFC 16 rules 40 and 58: what a server would change does not reach it`, async (t) => {
    await using db = await desk(t, engine);
    const { transaction } = db;
    const wrong: [Form, unknown][] = [
      ...[Number.NaN, Number.POSITIVE_INFINITY].map((value): [Form, unknown] => ["float", value]),
      ...["a\0b", "\ud800"].map((value): [Form, unknown] => ["text", value]),
      ["text", { a: 1 }],
      ["date", new Date(0)],
    ];
    for (const [form, value] of wrong) {
      await transaction(acme, async (session) => {
        // At once, and not through a promise: one that nobody waits for undoes the transaction.
        assert.throws(() => add(session, 1, form, value), TypeError);
        // The transaction still works, so the server heard nothing.
        assert.deepEqual(await readAll(session, form), []);
      });
    }
  });

  test(`${engine}: RFC 16 rules 40 and 52: an object that looks like the workspace of the call is refused`, async (t) => {
    await using db = await desk(t, engine);
    // The driver for PostgreSQL would send what `toPostgres` gives.
    const twoFaced = { value: acme, toPostgres: () => "019b0000-0000-7000-8000-00000000000b" };
    await db.transaction(acme, async ({ build, run }) => {
      assert.throws(() => run(build.insertInto("edge").values({ workspace_id: twoFaced, n: 1 })), TypeError);
    });
  });

  test(`${engine}: RFC 16 rule 38: a value that does not fit its form is an error, and is never changed`, async (t) => {
    await using db = await desk(t, engine);
    const { pool, read } = db;
    const failed = { name: "DatabaseError", code: "database.failed" };
    // As somebody else than the framework could write them.
    const others: [Form, string][] = [
      ["integer", "9007199254740993"],
      ["json", "'1e400'"],
    ];
    for (const [form, text] of others) {
      await pool.use(async ({ query }) => {
        await query("DELETE FROM edge", []);
        await query(`INSERT INTO edge (workspace_id, n, ${columnOf(form)}) VALUES ('${acme}', 1, ${text})`, []);
      });
      await assert.rejects(
        read(acme, (session) => readAll(session, form)),
        failed,
      );
    }
  });
}
