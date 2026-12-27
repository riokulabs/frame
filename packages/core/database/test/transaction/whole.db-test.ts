import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Field } from "@unpublished/schema";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import type { Shape } from "../../src/transaction/rows.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { fromOther } from "../../src/transaction/values.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { type Form, forms, same, storedAs, types } from "../support/edges.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const idOf = (n: number) => `019b0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];
const columnOf = (form: Form) => `v_${form.toLowerCase()}`;
const all: Shape = Object.fromEntries(forms.map((form) => [columnOf(form), form]));
const free = { required: false, unique: false } as const;

/** A table with a column of each form, as a newer release could have made it. `ask` is somebody beside the framework. */
async function desk(t: TestContext, engine: Engine) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 2 });
  const ask = (text: string) => pool.use(({ query }) => query(text, []));
  const columns = forms.map((form) => `${columnOf(form)} ${types[form][engine]}`);
  await ask(
    `CREATE TABLE edge (workspace_id uuid, id uuid, ${columns.join(", ")}, constructor bigint, PRIMARY KEY (workspace_id, id))`,
  );
  // Also when the test fails. Otherwise its connection would keep the process alive.
  return { ask, ...callsOf(engine, pool), [Symbol.asyncDispose]: () => pool.close(AbortSignal.timeout(2000)) };
}
const add = (session: Session, id: string, values: Readonly<Record<string, unknown>> = {}) =>
  session.run(session.build.insertInto("edge").values({ workspace_id: session.workspaceId, id, ...values }));

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 71 and 72: a value that no form names is kept, also at the edges`, async (t) => {
    await using db = await desk(t, engine);
    for (const form of forms) {
      const column = columnOf(form);
      const values: readonly unknown[] = same[form];
      const ids = values.map((_, index) => idOf(index));
      const { known, unknown } = await db.transaction(acme, async (session) => {
        await session.run(session.build.deleteFrom("edge").where("workspace_id", "=", acme));
        for (const [index, value] of values.entries()) {
          await add(session, idOf(index), { [column]: storedAs(form, value) });
        }
        return {
          known: await session.whole("edge", ids, all),
          unknown: await session.whole("edge", ids, { id: "id" }),
        };
      });
      assert.deepEqual(
        known.map(({ row }) => row[column]),
        values,
        form,
      );
      assert.deepEqual(
        unknown.map(({ row }) => row),
        ids.map((id) => ({ id })),
      );
      assert.deepEqual(
        unknown.map(({ others }) => fromOther(form, others[column] ?? null)),
        values,
        form,
      );
      // Those without a value are not there.
      assert.deepEqual(
        new Set(unknown.flatMap(({ others }) => Object.keys(others))),
        new Set(["workspace_id", column]),
      );
    }
  });

  test(`${engine}: (S) RFC 16 rules 68 and 71: the row of another workspace is not there`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, one, { v_text: "ours" }));
    await db.transaction(birch, async (session) => {
      await add(session, one, { v_text: "theirs" });
      await add(session, two, { v_text: "theirs" });
    });
    const found = await db.read(acme, (session) => session.whole("edge", [two, one, three, one], { id: "id" }));
    assert.deepEqual(found, [{ row: { id: one }, others: { workspace_id: acme, v_text: "ours" } }]);
  });
}
