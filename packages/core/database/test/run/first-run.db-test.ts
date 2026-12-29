import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import { type Database, openDatabase } from "../../src/connect/connect.ts";
import { formTables } from "../../src/run/journal.ts";
import { announce, contract, expand, fits, fitsWhole, listFits } from "../../src/run/run.ts";
import { createStatements, quoted, tablesOf } from "../../src/tables/tables.ts";
import { findTokens } from "../../src/tokens/tokens.ts";
import type { Session } from "../../src/transaction/transaction.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";
import { answer, as } from "../support/contracting.ts";
import { emptyDatabase, engines, onceOf } from "../support/empty-database.ts";
import {
  expected,
  historyOf,
  letLeaseEnd,
  journalOn as lines,
  namesOf,
  outcomeOf,
  type Plan,
} from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const once = onceOf(test);

const text = (ref: Ref, name: string, rest = {}): Field => ({
  ...{ ...ref, name, type: "string", max: 200, required: false, unique: false },
  ...rest,
});
const link = (ref: Ref, name: string, target: Ref): Field => ({
  ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict", required: false, unique: false },
});
const team = realCollection(app("col_team"), "team", [text(app("fld_name"), "name", { unique: true })]);
const ticketWith = (name: string) =>
  realCollection(app("col_ticket"), "ticket", [
    text(app("fld_subject"), name, { required: true, default: "it's" }),
    link(app("fld_team"), "team", app("col_team")),
  ]);
const survey = realCollection(csat("col_survey"), "csat.survey", [
  link(csat("fld_ticket"), "ticket", app("col_ticket")),
]);
const byExample = { csat: "@example/csat" };

/** The second renames a field and the third disables the plugin. */
const plans: readonly Plan[] = [
  [[ticketWith("subject"), team, survey], byExample],
  [[ticketWith("title"), team, survey], byExample],
  [[ticketWith("title"), team], {}],
];

const noteTable = ["CREATE TABLE note (a int)", "INSERT INTO note VALUES (7)"];

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 29: an empty database gets all tables, and a second run does nothing`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans.slice(0, 2));
    assert.deepEqual(await expand({ database, history }), { ok: true, done: namesOf(history) });
    const made = await tablesOnServer(database);
    assert.deepEqual(made, await expected(t, engine, [ticketWith("subject"), team, survey]));
    const before = await lines(database);
    for (const name of namesOf(history)) {
      for (const part of ["expand", "contract"]) {
        for (const step of ["begin", "end"]) {
          assert.ok(before.some((one) => one.name === name && one.part === part && one.step === step && one.finished));
        }
      }
    }
    assert.equal(
      before.every(({ finished }) => Boolean(finished)),
      true,
    );
    assert.deepEqual(await expand({ database, history }), { ok: true, done: [] });
    assert.deepEqual(await tablesOnServer(database), made);
    assert.deepEqual(await lines(database), before);
  });

  once(`${engine}: RFC 19 rule 27: the database of another app stays as it is`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const other = await historyOf(t, [[team], {}]);
    assert.deepEqual(await outcomeOf(expand({ database, history: other })), namesOf(other));
    await askServer(database, ...noteTable);
    const look = async () => [
      await tablesOnServer(database),
      await lines(database),
      await askServer(database, "SELECT holder FROM sys_migration_lease"),
      await askServer(database, "SELECT a FROM note"),
    ];
    const before = await look();
    const history = await historyOf(t, ...plans);
    assert.deepEqual(await outcomeOf(expand({ database, history })), ["migration.changed"]);
    assert.deepEqual(await look(), before);
  });

  test(`${engine}: S-076.3 a database that this version does not understand is refused by all, and stays as it is`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [[team], {}]);
    const [name = ""] = namesOf(history);
    const run = { database, history };
    const form = async () =>
      (await askServer(database, "SELECT begun, expanded, oldest FROM sys_form")).map((row) =>
        Object.values(row).map(Number),
      );
    /** What a server hears that starts, and then `expand` and `contract`. */
    const heard = async () => {
      const server = await as(
        database,
        async (one) => (await announce(one, history, idOf(1))) ?? (await fits(one, history)),
      );
      return [server?.code ?? "fits", ...(await outcomeOf(contract(run))), ...(await outcomeOf(expand(run)))];
    };
    const set = (values: string) => askServer(database, `UPDATE sys_form SET ${values}`);

    assert.equal(await answer(database, history), "migration.not_applied", "an empty database");
    const [make = ""] = createStatements(engine, formTables(engine));
    await askServer(database, make);
    assert.equal(await answer(database, history), "migration.not_applied", "a first run was killed before the row");
    assert.deepEqual(await outcomeOf(expand(run)), [name]);
    assert.deepEqual(await form(), [[1, 1, 1]]);
    assert.deepEqual(await heard(), ["fits"]);
    await askServer(database, "DELETE FROM sys_process");

    const old = "migration.release_too_old";
    const strange = "migration.unknown_version";
    const cases: readonly (readonly [is: string, change: () => Promise<unknown>, heard: readonly string[]])[] = [
      ["contracted for a newer version", () => set("begun = 2, expanded = 2, oldest = 2"), [old, old, old]],
      ["expanded for a newer version", () => set("oldest = 1"), ["fits", old, old]],
      ["without the row", () => askServer(database, "DELETE FROM sys_form"), [strange, strange, strange]],
      ["half a restore", () => askServer(database, "DROP TABLE sys_form"), [strange, strange, strange]],
    ];
    for (const [is, change, expects] of cases) {
      await change();
      const look = async () => [await tablesOnServer(database), await lines(database)];
      const before = await look();
      assert.deepEqual(await heard(), expects, is);
      assert.deepEqual(await look(), before, is);
      // Whoever only wants a new key for tokens asks this, and nothing else.
      const list = await as(database, (one) => listFits(one, undefined));
      assert.equal(list?.code ?? "fits", expects[0], is);
      const wrote = await askServer(database, "SELECT id FROM sys_process");
      assert.equal(wrote.length, expects[0] === "fits" ? 1 : 0, is);
      await askServer(database, "DELETE FROM sys_process");
    }
  });

  test(`${engine}: S-076.3 a restore that was cut behind the journal does not start, and names what is missing`, async (t) => {
    let app: Database | undefined;
    t.after(() => app?.close()); // Before the database is made, because nobody may be connected when it is dropped.
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans.slice(0, 1));
    assert.ok((await expand({ database, history })).ok);
    app = await openDatabase(database);
    assert.equal(await fitsWhole(app, history), undefined);
    // MariaDB brings back one table after another. PostgreSQL brings back all records first, and then the keys, foreign keys last.
    const { cut, places } = {
      mariadb: {
        cut: ["SET foreign_key_checks = 0", "DROP TABLE ticket", "DROP TABLE team"],
        places: ["table team", "table ticket"],
      },
      postgres: {
        cut: [
          "ALTER TABLE ticket DROP CONSTRAINT sys_fk_ticket_8b8d0cd1b8",
          "ALTER TABLE team DROP CONSTRAINT sys_uq_team_4ced5b9b37",
        ],
        places: ["key sys_uq_team_4ced5b9b37 of the table team", "key sys_fk_ticket_8b8d0cd1b8 of the table ticket"],
      },
    }[engine];
    await askServer(database, ...cut);
    const problem = await fitsWhole(app, history);
    assert.equal(problem?.code, "migration.parts_missing");
    assert.match(problem.message, /and 2 tables or keys that they made are missing\.$/u);
    assert.deepEqual(
      problem.where.map((one) => "place" in one && one.place),
      places,
    );
  });

  test(`${engine}: S-076.3 a first run that is killed is never taken for half a restore, and goes on`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [[team], {}]);
    for (const [at, when] of [
      ["sys_form", "after"],
      ["sys_directory", "before"],
      ["sys_workspace", "after"],
      ["team", "after"],
    ] as const) {
      const { options } = await mortal(t, database, { at: `TABLE ${quoted(engine, at)}`, when });
      await assert.rejects(expand({ database: options, history }), { code: "database.unavailable" }, at);
      assert.equal(await answer(database, history), "migration.not_applied", at);
      const rows = await askServer(database, "SELECT 1 FROM sys_form");
      assert.equal(rows.length, at === "sys_form" ? 0 : 1, at);
      if (at !== "sys_form") {
        await askServer(database, letLeaseEnd);
      }
    }
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
    assert.equal(await answer(database, history), "fits");
    assert.deepEqual(await tablesOnServer(database), await expected(t, engine, [team]));
  });
}

const helpers: Field = {
  ...{ ...app("fld_helpers"), name: "helpers", type: "relation", many: true, target: app("col_team") },
  ...{ global: false, onDelete: "restrict" },
};
const crowded = [
  realCollection(app("col_ticket"), "ticket", [link(app("fld_team"), "team", app("col_team")), helpers]),
  team,
];
const uuidOf = (n: string) => `('019b0000-0000-7000-8000-' || lpad((${n})::text, 12, '0'))::uuid`;
/** One member with a role, a token and a ticket for each number, in the workspace with the number that `workspace` gives. */
function fill(links: string, workspace: string, from: number, to: number): readonly string[] {
  const own = uuidOf(workspace);
  const each = (table: string, columns: string, values: string) =>
    `INSERT INTO ${table} (workspace_id, ${columns}) SELECT DISTINCT ${own}, ${values} FROM generate_series(${from}, ${to}) n`;
  const id = uuidOf("n");
  const always = "version, edit_version, created_at, updated_at";
  return [
    each("team", `id, ${always}`, `${own}, 1, 1, now(), now()`),
    each("sys_member", `id, kind, state, ${always}`, `${id}, 'person', 'active', 1, 1, now(), now()`),
    each("sys_member_role", "member_id, role, given_at", `${id}, 'agent', now()`),
    each(
      "sys_token",
      "id, version, member_id, name, scope, days, made_at, ends_at",
      `${id}, 1, ${id}, 'shop', 'read', 90, now(), now() + interval '1 day'`,
    ),
    each("sys_token_secret", "id, token_id, hash, first, made_at", `${id}, ${id}, 'hash', 'fwt_', now()`),
    each("ticket", `id, team_id, ${always}`, `${id}, ${own}, 1, 1, now(), now()`),
    each(links, "record, target", `${id}, ${own}`),
  ];
}
/** How many rows the server has read in all, once only so many are still there: a connection says it at its end. */
async function rowsRead(database: Parameters<typeof askServer>[0], left = 0): Promise<number> {
  const others = "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()";
  for (const end = Date.now() + 5000; (await askServer(database, others)).length > left; ) {
    assert.ok(Date.now() < end, "Somebody is still there.");
  }
  const [row] = await askServer(
    database,
    `SELECT (SELECT sum(seq_tup_read) FROM pg_stat_user_tables) + (SELECT sum(idx_tup_read) FROM pg_stat_user_indexes) AS count`,
  );
  return Number(row?.["count"]);
}

for (const [world, [workspace, last]] of Object.entries({
  "1,000 workspaces with one member": ["n", 1000],
  "one workspace with 20,000 members": ["1", 20_000],
} as const)) {
  once(
    `postgres: S-055.1 8,000 members come into a new workspace beside ${world}, and nobody waits until the server has looked`,
    async (t) => {
      const database = await emptyDatabase(t, "postgres");
      const history = await historyOf(t, [crowded, {}]);
      assert.ok((await expand({ database, history })).ok);
      const built = tablesOf("postgres", realModel(...crowded));
      const tables = built.ok ? built.tables : assert.fail("no tables");
      const links = tables.find((table) => table.links !== undefined)?.name ?? assert.fail("no links");
      const filled = ["team", "sys_member", "sys_member_role", "sys_token", "sys_token_secret", "ticket", links];
      await askServer(
        database,
        ...filled.map((table) => `ALTER TABLE ${table} SET (autovacuum_enabled = false)`),
        ...[...fill(links, workspace, 1, last), "ANALYZE", ...fill(links, "900000", 100_001, 108_000)],
      );
      const before = await rowsRead(database);

      const keysOf = (name: string) => tables.find((table) => table.name === name)?.keys;
      const open = await openDatabase({ ...database, keysOf });
      const [own, one, two] = ["000000900000", "000000104000", "000000104001"].map(
        (end) => `019b0000-0000-7000-8000-${end}`,
      ) as [string, string, string];
      assert.deepEqual([...(await findTokens(open, own, [one])).keys()], [one]);
      const found = await open.transaction(own, async ({ build, rows, lock }) => {
        const by = (table: string, column: string, ids: readonly string[], shown = "id") =>
          rows(
            build.selectFrom(table).select(`${shown} as id`).where("workspace_id", "=", own).where(column, "in", ids),
            {
              id: "text",
            },
          );
        return [
          await by("sys_member_role", "member_id", [one], "role"),
          await by("ticket", "id", [one, two]),
          await by(links, "record", [one], "target"),
          await lock("ticket", [one]),
          await lock("ticket", [one], 1),
        ].map(({ length }) => length);
      });
      await open.close();
      assert.deepEqual(found, [1, 2, 1, 1, 1]);
      const read = (await rowsRead(database)) - before;
      assert.ok(read < 500, `${read} rows were read.`);
    },
  );
}

/** An app with so few records that the server has looked at them, and then 8,000 more from somebody else, at which it has not looked. */
async function growing(t: TestContext, records: number) {
  const database = await emptyDatabase(t, "postgres");
  const history = await historyOf(t, [crowded, {}]);
  assert.ok((await expand({ database, history })).ok);
  const built = tablesOf("postgres", realModel(...crowded));
  const tables = built.ok ? built.tables : assert.fail("no tables");
  const links = tables.find((table) => table.links !== undefined)?.name ?? assert.fail("no links");
  const filled = ["sys_member", "sys_member_role", "sys_token", "ticket"];
  await askServer(
    database,
    ...filled.map((table) => `ALTER TABLE ${table} SET (autovacuum_enabled = false)`),
    ...[...fill(links, "1", 1, records), "ANALYZE"],
  );
  const keysOf = (name: string) => tables.find((table) => table.name === name)?.keys;
  const open = await openDatabase({ ...database, keysOf, max: 1 });
  const own = "019b0000-0000-7000-8000-000000000001";
  /** Ten, because the server makes a plan of its own for each of the first five. */
  const tenTimes = async (work: (session: Session) => Promise<unknown>) => {
    for (let number = 0; number < 10; number += 1) {
      await open.transaction(own, work);
    }
  };
  return {
    ...{ own, tenTimes },
    // One team is enough, so the first part of the filling is left out.
    grow: () => askServer(database, ...fill(links, "1", 100_001, 108_000).slice(1)),
    async readBy(work: () => Promise<void>) {
      const before = await rowsRead(database, 1);
      await work();
      await open.close();
      return (await rowsRead(database)) - before;
    },
  };
}
const changeOf = (own: string, id: string) => async ({ build, lock, run }: Session) => {
  await lock("ticket", [id]);
  const change = build.updateTable("ticket").set({ version: 1 }).where("workspace_id", "=", own);
  assert.equal(await run(change.where("id", "=", id)), 1);
};

once("postgres: S-055.1 a change stays quick when its table was small as the server made the plan", async (t) => {
  const { own, tenTimes, grow, readBy } = await growing(t, 5);
  const change = changeOf(own, "019b0000-0000-7000-8000-000000000003");
  await tenTimes(change);
  await grow();
  const read = await readBy(() => tenTimes(change));
  assert.ok(read < 500, `${read} rows were read.`);
});

once("postgres: S-055.1 an app with one member goes on when thousands came in, a second later", async (t) => {
  const { own, tenTimes, grow, readBy } = await growing(t, 1);
  const change = changeOf(own, own);
  const work = async (session: Session) => {
    // As the framework asks who comes with a token.
    const asked = session.build
      .selectFrom("sys_member as m")
      .leftJoin("sys_member_role as r", (join) =>
        join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", own),
      )
      .innerJoin("sys_token as token", (join) =>
        join.onRef("token.member_id", "=", "m.id").on("token.workspace_id", "=", own),
      )
      .select(["m.id as id", "r.role as role"])
      .where("m.workspace_id", "=", own)
      .where("token.id", "in", [own])
      .orderBy("r.role");
    assert.equal((await session.rows(asked, { id: "id", role: "text" }, { isByKey: true })).length, 1);
    await change(session);
  };
  await tenTimes(work);
  await grow();
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + 1000);
  const read = await readBy(() => tenTimes(work));
  assert.ok(read < 500, `${read} rows were read.`);
});

once(
  "postgres: S-055.1 each table of ours has the hint, also a month and one of an older release, and a foreign one stays as it was",
  async (t) => {
    const database = await emptyDatabase(t, "postgres");
    const history = await historyOf(t, [[team], {}]);
    assert.ok((await expand({ database, history })).ok);
    const without = async () =>
      (
        await askServer(
          database,
          `SELECT c.relname AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
         WHERE i.indisprimary AND a.attname = 'workspace_id' AND a.attoptions IS NULL ORDER BY name`,
        )
      ).map(({ name }) => name);
    assert.deepEqual(await without(), []);
    await askServer(
      database,
      ...["team", "sys_commit_rest"].map(
        (table) => `ALTER TABLE ${table} ALTER COLUMN workspace_id RESET (n_distinct)`,
      ),
      "CREATE TABLE report (workspace_id uuid, day date, PRIMARY KEY (workspace_id, day))",
    );
    assert.deepEqual(await without(), ["report", "sys_commit_rest", "team"]);
    assert.ok((await expand({ database, history })).ok);
    assert.deepEqual(await without(), ["report"]);
    // No `expand` comes after this one.
    await askServer(
      database,
      "CALL sys_add_month('sys_commit', (date_trunc('month', now()) + interval '9 months')::date)",
    );
    assert.deepEqual(await without(), ["report"]);
  },
);
