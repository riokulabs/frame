import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, refused } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const first = "019b0000-0000-7000-8000-000000000001";
const second = "019b0000-0000-7000-8000-000000000002";
const shape = { id: "id", subject: "text" } as const;

/** One connection, so that each call gets the one that the call before it left. */
async function desk(t: TestContext, engine: Engine, max = 1) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max });
  const text = "workspace_id uuid NOT NULL, id uuid NOT NULL, subject varchar(100), PRIMARY KEY (workspace_id, id)";
  await pool.use((connection) => connection.query(`CREATE TABLE ticket (${text})`, []));
  return { pool, ...callsOf(engine, pool) };
}
const add = (session: Session, id: string, subject: string | null) =>
  session.run(session.build.insertInto("ticket").values({ workspace_id: session.workspaceId, id, subject }));
const tickets = (session: Session) =>
  session.rows(
    session.build
      .selectFrom("ticket")
      .select(["id", "subject"])
      .where("workspace_id", "=", session.workspaceId)
      .orderBy("id"),
    shape,
  );
/** The test itself closes the pool, so that a connection that is left open fails it. */
const closing = async (pool: Pool, work: () => Promise<void>) => {
  try {
    await work();
  } finally {
    await pool.close(AbortSignal.timeout(2000));
  }
};
const failed = { name: "DatabaseError", code: "database.failed" };

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 9, 14 and 31: saves for one workspace, and a value arrives as it was`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      const subject = `it's "here" \\ ; -- $1 ? \``;
      const count = await transaction(acme, async (session) => {
        assert.equal(session.workspaceId, acme);
        assert.equal(await add(session, first, subject), 1);
        assert.equal(await add(session, second, null), 1);
        return 2;
      });
      assert.equal(count, 2);
      assert.deepEqual(await read(acme, tickets), [
        { id: first, subject },
        { id: second, subject: null },
      ]);
      assert.deepEqual(await read(birch, tickets), []);
      const changed = await transaction(acme, (session) =>
        session.run(session.build.updateTable("ticket").set({ subject }).where("workspace_id", "=", acme)),
      );
      assert.equal(changed, 2, "RFC 16 rule 32: also the one that had this text already");
    });
  });

  test(`${engine}: RFC 16 rule 31: no value stands in the text of a statement`, async (t) => {
    const { pool } = await desk(t, engine);
    await closing(pool, async () => {
      const sent: { text: string; values: readonly unknown[] }[] = [];
      const { transaction } = callsOf(engine, {
        ...pool,
        use: (run) =>
          pool.use((connection) =>
            run({
              ...connection,
              query(text, values) {
                sent.push({ text, values });
                return connection.query(text, values);
              },
            }),
          ),
      });
      await transaction(acme, (session) => add(session, first, "it's here"));
      const insert = sent.find(({ text }) => text.startsWith("insert"));
      assert.deepEqual(insert, {
        text: {
          postgres: 'insert into "ticket" ("workspace_id", "id", "subject") values ($1, $2, $3)',
          mariadb: "insert into `ticket` (`workspace_id`, `id`, `subject`) values (?, ?, ?)",
        }[engine],
        values: [acme, first, "it's here"],
      });
    });
  });

  test(`${engine}: RFC 16 rule 14: undoes all when the function throws, and throws the same`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      for (const thrown of [new Error("no"), "a text", undefined]) {
        const result = await transaction(acme, async (session) => {
          await add(session, first, "a");
          throw thrown;
        }).then(
          () => assert.fail("it was saved"),
          (error: unknown) => ({ error }),
        );
        assert.equal(result.error, thrown);
        assert.deepEqual(await read(acme, tickets), []);
      }
    });
  });

  test(`${engine}: RFC 16 rule 15: nothing can be written in a read, and the next call can write`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      await assert.rejects(
        read(acme, (session) => add(session, first, "a")),
        failed,
      );
      await transaction(acme, (session) => add(session, second, "b"));
      assert.deepEqual(await read(acme, tickets), [{ id: second, subject: "b" }]);
    });
  });

  test(`${engine}: RFC 16 rules 14 and 15: each statement sees what others saved before it`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine, 2);
    const others = callsOf(engine, { ...pool }); // With the same pool, a call inside another is refused (rule 22).
    await closing(pool, async () => {
      for (const [call, id] of [
        [read, first],
        [transaction, second],
      ] as const) {
        const [before, after] = await call(acme, async (session) => {
          const old = await tickets(session);
          await others.transaction(acme, (other) => add(other, id, "new"));
          return [old, await tickets(session)];
        });
        assert.equal(
          before?.some((ticket) => ticket.id === id),
          false,
        );
        assert.equal(
          after?.some((ticket) => ticket.id === id),
          true,
        );
      }
    });
  });

  test(`${engine}: RFC 16 rule 23: statements run one after another, in the order of the calls`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      const seen = await transaction(acme, async (session) => {
        const change = (subject: string) =>
          session.run(session.build.updateTable("ticket").set({ subject }).where("workspace_id", "=", acme));
        // Nobody waits for the first three before the last one is asked for.
        const all = await Promise.all([add(session, first, "a"), change("b"), change("c"), tickets(session)]);
        return all[3];
      });
      assert.deepEqual(seen, [{ id: first, subject: "c" }]);
      assert.deepEqual(await read(acme, tickets), [{ id: first, subject: "c" }]);
    });
  });

  test(`${engine}: RFC 16 rules 24 and 50: what nobody waited for never reaches the next call`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      let kept: Session | undefined;
      await assert.rejects(
        transaction(acme, async (session) => {
          kept = session;
          void add(session, first, "forgotten");
          void add(session, first, "this one fails, and must not end the process");
          throw new Error("no");
        }),
        /^Error: no$/,
      );
      assert.deepEqual(await read(acme, tickets), [], "undone");
      await transaction(acme, async (session) => {
        void add(session, second, "forgotten");
      });
      assert.deepEqual(await read(acme, tickets), [{ id: second, subject: "forgotten" }], "saved with the rest");
      assert.ok(kept);
      // Its connection belongs to somebody else by now.
      await assert.rejects(add(kept, first, "late"), { name: "TypeError", message: /after its function ended/ });
      assert.equal((await read(acme, tickets)).length, 1);
    });
  });

  test(`${engine}: RFC 16 rule 30: a statement runs only through a session`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      await transaction(acme, async ({ build }) => {
        const insert = build.insertInto("ticket").values({ workspace_id: acme, id: first });
        const ways: (() => Promise<unknown>)[] = [
          () => insert.execute(),
          () => insert.executeTakeFirst(),
          () => build.executeQuery(insert.compile()),
          () => build.transaction().execute((inner) => inner.insertInto("ticket").values({ id: first }).execute()),
          () => build.connection().execute((inner) => inner.selectFrom("ticket").selectAll().execute()),
          () => build.schema.dropTable("ticket").execute(),
          () => build.selectFrom("ticket").selectAll().stream().next(),
        ];
        for (const way of ways) {
          await assert.rejects(way, { name: "TypeError", message: /session\.rows or session\.run/ }, String(way));
        }
      });
      assert.deepEqual(await read(acme, tickets), []);
    });
  });

  test(`${engine}: RFC 16 rule 37: each column has a form, and each form a column`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      const all = (session: Session) =>
        session.build.selectFrom("ticket").select(["id", "subject"]).where("workspace_id", "=", acme);
      const wrong: [(session: Session) => Promise<unknown>, RegExp][] = [
        [(session) => session.rows(all(session), { id: "id" }), /^TypeError: .*"subject" has no form/],
        [(session) => session.rows(all(session), { ...shape, number: "integer" }), /"number" has no column/],
        [(session) => session.rows(all(session).select("id as subject"), shape), /"subject" comes twice/],
      ];
      const refuseAll = async () => {
        for (const [ask, message] of wrong) {
          await assert.rejects(read(acme, ask), message);
        }
      };
      // Also without a row, so that the fault is found before there is one.
      await refuseAll();
      await transaction(acme, (session) => add(session, first, "a"));
      await refuseAll();
    });
  });
}

test("RFC 16 rule 23: a driver gets the next statement when the one before it is done", async () => {
  const seen: string[] = [];
  const connection = {
    async query(text: string) {
      // settings.db-test.ts looks at what stands in it.
      const name = text.replace(/^SELECT pg_catalog\.set_config.*/, "settings");
      seen.push(`${name} starts`);
      await pause(1);
      seen.push(`${name} ends`);
      return { rows: [], columns: [], count: 0 };
    },
    ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
  };
  const { read } = callsOf("postgres", { use: (run) => run(connection), close: async () => {} });
  await read(acme, async (session) => {
    for (const table of ["ticket", "team"]) {
      void session.run(session.build.deleteFrom(table).where("workspace_id", "=", acme));
    }
  });
  const begin = "BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY";
  const deleted = (table: string) => `delete from "${table}" where "workspace_id" = $1`;
  assert.deepEqual(
    seen,
    [begin, "settings", deleted("ticket"), deleted("team"), "COMMIT"].flatMap((text) => [
      `${text} starts`,
      `${text} ends`,
    ]),
  );
});

test("RFC 16 rule 50: a connection whose transaction may still be open is closed", async () => {
  for (const [fails, closed] of [
    ["START", 1],
    ["BEGIN", 1],
    ["ROLLBACK", 1],
    ["COMMIT", 0],
  ] as const) {
    let broken = 0;
    const connection = {
      async query(text: string) {
        if (text.startsWith(fails)) {
          throw new Error(fails);
        }
        return { rows: [], columns: [], count: 0 };
      },
      ...{ works: () => true, clean: async () => {}, end: async () => {} },
      breakOff: () => {
        broken += 1;
      },
    };
    const { transaction } = callsOf(fails === "BEGIN" ? "postgres" : "mariadb", {
      use: (run) => run(connection),
      async close() {},
    });
    const work = async () => {
      if (fails === "ROLLBACK") {
        throw new Error("thrown by the function");
      }
    };
    const message = fails === "ROLLBACK" ? "thrown by the function" : fails;
    const heard = fails === "COMMIT" ? { code: "database.outcome_unknown" } : { message };
    await assert.rejects(transaction(acme, work), heard);
    assert.equal(broken, closed, fails);
  }
});

test("RFC 16 rules 21 and 48: a limit that ends the saving does not say that nothing was saved", async () => {
  for (const [engine, code] of [
    ["postgres", "57014"],
    ["mariadb", 1969],
  ] as const) {
    let tries = 0;
    const connection = {
      async query(text: string) {
        if (text === "COMMIT") {
          tries += 1;
          throw refused({ code }, text, undefined);
        }
        return { rows: [], columns: [], count: 0 };
      },
      ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
    };
    const { transaction } = callsOf(engine, { use: (run) => run(connection), async close() {} });
    const error = await transaction(acme, async () => {}).catch((reason) => reason);
    assert.deepEqual([error.code, error.cause.code, tries], ["database.outcome_unknown", code, 1]);
    assert.doesNotMatch(error.message, /Nothing was saved/);
  }
});
