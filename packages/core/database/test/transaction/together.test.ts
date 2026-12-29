// Several writes in one message, as text. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Compilable } from "kysely";
import type { Engine } from "../../src/connect/connect.ts";
import { checkFor, isKept } from "../../src/transaction/kept.ts";
import type { Session } from "../../src/transaction/session.ts";
import { partOfBlock, writesTogether } from "../../src/transaction/together.ts";
import { sessionsOn } from "../../src/transaction/transaction.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const [one, two] = ["019b0000-0000-7000-8000-000000000001", "019b0000-0000-7000-8000-000000000002"];
const nobody = async (): Promise<never> => assert.fail("Nothing is sent.");
const buildFor = (engine: Engine) => sessionsOn(engine)(acme, nobody, nobody, "transaction").build;
type Build = Session["build"];

const change = (build: Build, value: string) =>
  build.updateTable("ticket").set({ title: value }).where("workspace_id", "=", acme).where("id", "=", one);
const note = (build: Build, ...ids: readonly string[]) =>
  build.insertInto("note").values(ids.map((id) => ({ workspace_id: acme, id })));
const together = (engine: Engine, writes: (build: Build) => readonly Compilable<unknown>[]) =>
  writesTogether(engine, checkFor(engine), writes(buildFor(engine)), acme);

test("S-055.1 the values of each write stay with it, or a change would save what belongs to another one", () => {
  const parameters = ["Tent", acme, one, acme, two];
  const onPostgres = together("postgres", (build) => [change(build, "Tent"), note(build, two)]);
  assert.deepEqual(onPostgres, {
    sql:
      'WITH w0 AS (update "ticket" set "title" = $1 where "workspace_id" = (select cast($2 as uuid)) and "id" = $3 RETURNING 1), ' +
      'w1 AS (insert into "note" ("workspace_id", "id") values ($4, $5) RETURNING 1) ' +
      "SELECT (SELECT count(*) FROM w0) AS n0, (SELECT count(*) FROM w1) AS n1",
    parameters,
  });
  const onMariadb = together("mariadb", (build) => [change(build, "Tent"), note(build, two)]);
  assert.deepEqual(onMariadb, {
    sql:
      "BEGIN NOT ATOMIC SET @fw_part = 0; update `ticket` set `title` = ? where `workspace_id` = ? and `id` = ?; " +
      "SET @fw_rows_0 = ROW_COUNT(); SET @fw_part = 1; insert into `note` (`workspace_id`, `id`) values (?, ?); " +
      "SET @fw_rows_1 = ROW_COUNT(); SELECT @fw_rows_0 AS n0, @fw_rows_1 AS n1; END",
    parameters,
  });
  assert.equal(partOfBlock(onMariadb.sql, 1), "insert into `note` (`workspace_id`, `id`) values (?, ?)");
  // With several rows there is a text for each number of them, and the server would keep them all.
  const several = together("postgres", (build) => [change(build, "Tent"), note(build, one, two)]);
  assert.deepEqual([isKept(onPostgres), isKept(several)], [true, false]);
});

test("S-055.1 what would lose a change or read an old value never goes together with others", () => {
  const refused: readonly ((build: Build) => readonly Compilable<unknown>[])[] = [
    (build) => [change(build, "a"), change(build, "b")],
    (build) => [
      build
        .updateTable("ticket")
        .set((eb) => ({ votes: eb("votes", "+", 1) }))
        .where("workspace_id", "=", acme)
        .where("id", "=", one),
    ],
    (build) => [build.updateTable("ticket").set({ title: "a" }).where("workspace_id", "=", acme)],
    // On MariaDB they would see what the first write has done, and on PostgreSQL what was there before it.
    (build) => {
      const notes = build.selectFrom("note").select("id").where("workspace_id", "=", acme);
      return [change(build, "a").where("id", "in", notes)];
    },
    (build) => {
      const notes = build.selectFrom("note").select("id").where("workspace_id", "=", acme);
      return [change(build, "a").where(({ exists }) => exists(notes))];
    },
    (build) => [change(build, "a").whereRef("id", "=", "id")],
    (build) => [build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", "=", one)],
    (build) => [build.selectFrom("ticket").select("id").where("workspace_id", "=", acme)],
  ];
  for (const engine of ["postgres", "mariadb"] as const) {
    for (const writes of refused) {
      assert.throws(() => together(engine, writes), TypeError);
    }
  }
});

test("S-055.1 in a change, only what goes by a whole key keeps its plan, or a list in a large workspace would get that of a small one", async () => {
  const named = async (kind: "read" | "transaction", ask: (session: Session) => Promise<unknown>) => {
    let isNamed = false;
    const query = async (_text: string, _values: readonly unknown[], _ms?: number, isKept = false) => {
      isNamed ||= isKept;
      return { rows: [], columns: ["id"], types: [], count: 0 };
    };
    await ask(sessionsOn("postgres")(acme, query, (work) => work(), kind));
    return isNamed;
  };
  const listOf = ({ build }: Session) => build.selectFrom("note").select("id").where("workspace_id", "=", acme);
  const rename = ({ build }: Session) =>
    build.updateTable("note").set({ title: "Tent" }).where("workspace_id", "=", acme);
  const asks: Readonly<Record<string, (session: Session) => Promise<unknown>>> = {
    list: (session) => session.rows(listOf(session), { id: "id" }),
    "one by its key": (session) => session.rows(listOf(session).where("id", "=", one), { id: "id" }, { isByKey: true }),
    lock: (session) => session.lock("note", [one]),
    "a change of one": (session) => session.run(change(session.build, "Tent")),
    "one more in one": (session) => {
      const more = session.build.updateTable("note").set(({ eb }) => ({ turn: eb("turn", "+", 1) }));
      return session.run(more.where("workspace_id", "=", acme).where("id", "=", one));
    },
    "a change of all": (session) => session.run(rename(session)),
  };
  const found = async (kind: "read" | "transaction") => {
    const all: string[] = [];
    for (const [what, ask] of Object.entries(asks)) {
      if (await named(kind, ask)) {
        all.push(what);
      }
    }
    return all;
  };
  assert.deepEqual(await found("transaction"), ["one by its key", "lock", "a change of one", "one more in one"]);
  assert.deepEqual(await found("read"), Object.keys(asks));
});
