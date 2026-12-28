// What an action keeps back until its end. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseError, type Session } from "@unpublished/database";
import { holdingOver, type Write } from "../src/held-writes.ts";

const queryOf = (name: string) => name as unknown as Write["query"];
const write = (into: string, more: Partial<Write> = {}): Write => ({ into, query: queryOf(`write ${into}`), ...more });

/** Notes what is sent, one line for each message. */
function noting(refusal?: DatabaseError) {
  const sent: string[] = [];
  const send = async (...what: readonly unknown[]) => {
    sent.push(what.join(" + "));
    if (refusal !== undefined) {
      throw refusal;
    }
    return what.map(() => 1);
  };
  const plain = {
    run: async (query: unknown) => (await send(query))[0],
    runAll: (writes: readonly unknown[]) => send(...writes),
    rows: async (query: unknown) => {
      await send(query);
      return [];
    },
    prepared: () => ({ about: {}, count: 1, rows: () => send("list") }),
  } as unknown as Session;
  return { sent, session: holdingOver(plain) };
}

test("S-055.1 whoever reads sees what was changed before, and all of it goes in one message", async () => {
  const { sent, session } = noting();
  await session.hold(write("ticket"));
  await session.hold(write("search"));
  await session.rows(queryOf("read"), {});
  // Two rows of one table cannot go together: on PostgreSQL, one of them would be lost.
  await session.hold(write("ticket"));
  await session.hold(write("ticket"));
  await session.prepared({ form: "all", given: {}, make: () => ({ about: {}, statements: [] }) }).rows(0, {}, {});
  await session.hold(write("ticket"));
  await session.settle();
  assert.deepEqual(sent, [
    ...["write ticket + write search", "read"],
    ...["write ticket", "write ticket", "list", "write ticket"],
  ]);
});

test("S-055.1 what a write still has to do after its message does not wait for itself, or the record would stay locked", async () => {
  const { sent, session } = noting();
  await session.hold(write("ticket"));
  await session.hold(write("search", { onCount: async (_, plain) => void (await plain.run(queryOf("add a row"))) }));
  await session.rows(queryOf("read"), {});
  assert.deepEqual(sent, ["write ticket + write search", "add a row", "read"]);
});

test("S-055.1 after a held change was refused, nothing else is sent, and the caller hears which one it was", async () => {
  const cause = { code: "23505", table: "search" };
  const { sent, session } = noting(new DatabaseError("database.unique", "Taken.", cause));
  await session.hold(write("ticket", { onRefusal: () => new Error("of the ticket") }));
  await session.hold(write("search", { onRefusal: () => new Error("of the search") }));
  await assert.rejects(session.rows(queryOf("read"), {}), { message: "of the search" });
  await assert.rejects(session.settle(), { message: "of the search" });
  assert.deepEqual(sent, ["write ticket + write search"]);
});
