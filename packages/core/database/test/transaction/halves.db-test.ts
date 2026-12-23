// RFC 16 rule 63 on a server: an order, a limit and brackets count where they were written.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPool, type Pool } from "../../src/connect/connect.ts";
import { checkedStatement } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { type Builder, builders, treeOf } from "../support/statements.ts";
import { acme, own } from "../support/ties.ts";

const casesOf = (build: Builder) => {
  const tickets = (...ids: string[]) => own(build, "ticket").select("ticket.id").where("ticket.id", "in", ids);
  const last = tickets("2", "3").orderBy("ticket.id", "desc");
  const only2 = tickets("1", "2").except(tickets("1"));
  const inner = (query: typeof last) => build.selectFrom(query.as("x")).select("x.id as id");
  return {
    "a page of the whole": [tickets("1", "2").union(tickets("3", "4")).orderBy("id").limit(2).offset(1), ["2", "3"]],
    "a limit in brackets": [tickets("1").union((e) => e.parens(last.limit(1))), ["1", "3"]],
    "an offset in brackets": [tickets("1").union((e) => e.parens(last.limit(1).offset(1))), ["1", "2"]],
    "an except in brackets": [tickets("1").union((e) => e.parens(only2)), ["1", "2"]],
    "a limit in an inner query": [tickets("1").union(inner(last.limit(1))), ["1", "3"]],
    "an offset in an inner query": [tickets("1").union(inner(last.limit(1).offset(1))), ["1", "2"]],
    "an except in an inner query": [tickets("1").union(inner(only2)), ["1", "2"]],
  } as const;
};

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 63: a half with an end of its own gives the right records`, async (t) => {
    let pool: Pool | undefined;
    // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
    t.after(() => pool?.close(AbortSignal.timeout(2000)));
    pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
    await pool.use(async ({ query }) => {
      await query("CREATE TABLE ticket (workspace_id uuid, id varchar(9))", []);
      await query(
        `INSERT INTO ticket VALUES ${["1", "2", "3", "4"].map((id) => `('${acme}', '${id}')`).join(", ")}`,
        [],
      );
      for (const [what, [statement, expected]] of Object.entries(casesOf(builders[engine]))) {
        const checked = checkedStatement({ toOperationNode: () => treeOf(statement) }, engine, acme);
        const { rows } = await query(checked.sql, checked.parameters);
        const ids = rows.map((row) => String((row as { id: unknown }).id));
        // Without an order of the whole, the server chooses one.
        assert.deepEqual(what === "a page of the whole" ? ids : ids.toSorted(), expected, what);
      }
    });
  });
}
