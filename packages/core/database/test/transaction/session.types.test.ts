// The types of a session. The compiler is what tests them: a line that is wrong, or an expected error that does not
// come, fails "types".
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import type { Database, Session } from "@unpublished/database";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const same = <A, B>(_: Same<A, B>) => {};

async function use(db: Database, session: Session) {
  const query = session.build.selectFrom("ticket").select(["id", "number", "notes"]);
  const rows = await session.rows(query, { id: "id", number: "integer", notes: "json" });
  // Each column can be empty (rule 39), and no other column can be read.
  same<
    typeof rows,
    readonly { readonly id: string | null; readonly number: number | null; readonly notes: Json | null }[]
  >(true);
  // @ts-expect-error there is no such form
  await session.rows(query, { id: "uuid" });
  // @ts-expect-error a statement is no text
  await session.run("DELETE FROM ticket");

  const found = await db.read("019b0000-0000-7000-8000-00000000000a", async () => 7);
  same<typeof found, number>(true);
  // @ts-expect-error there is no way without a workspace (rule 9)
  await db.transaction(async () => 7);
}

test("RFC 16 rules 9, 37 and 39: the forms of a shape are the types of its rows, and each call names a workspace", () => {
  assert.equal(typeof use, "function"); // Never called: half of its lines are wrong on purpose.
});
