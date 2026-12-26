// `start` on each server: the real program, as a process of its own (RFC 26 rules 1, 2 and 48, RFC 47 rule 1). Nothing here
// sends a signal: the program calls its own listener for it when a test writes to its input.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { openDatabase, stored } from "@unpublished/database";
import { program } from "../src/program.ts";
import { addressOf, appAfter, engine, files, line, password, setup } from "./support/database-app.ts";
import { folderWith, run } from "./support/program.ts";
import { production, running, start, startAnywhere, startOnServer } from "./support/starting.ts";

const failed = (stderr: string) => ({ code: 1, stdout: "", stderr });
const waiting = (stderr: string) => ({ code: 0, stdout: "", stderr });

test("RFC 26 rule 1: it starts the app, never asks for the password for migrations, and a stop is no failure", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const migration = {
    APP__CORE__DATABASE_MIGRATION_USER: "owner",
    APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:NOWHERE",
  };
  assert.deepEqual(await startOnServer(app, { ...addressOf(name), ...migration }), running);
});

test("(S) an app without a job empties its trash too, 30 days after the deletion", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const company = "019b0000-0000-7000-8000-0000000000aa";
  const database = await openDatabase({ ...setup, name, max: 1 });
  t.after(() => database.close());
  const ids = [1, 2].map((number) => `019b0000-0000-7000-8000-00000000000${number}`);
  await database.transaction(company, async ({ build, run }) => {
    for (const [index, id] of ids.entries()) {
      const at = stored("datetime", new Date(Date.now() - (index === 0 ? 31 : 29) * 86_400_000).toISOString());
      const own = { workspace_id: company, collection: "app.col_ticket" };
      await run(build.insertInto("sys_record").values({ ...own, id, state: "deleted" }));
      const row = { ...own, record: id, deletion: id, at, version: 2, values: stored("json", {}), form: 1 };
      await run(build.insertInto("sys_trash").values(row));
    }
  });
  const left = () =>
    database.read(company, ({ build, rows }) =>
      rows(build.selectFrom("sys_trash").select("record").where("workspace_id", "=", company), { record: "id" }),
    );
  await startOnServer(app, addressOf(name), async () => {
    for (const end = performance.now() + 10_000; (await left()).length > 1 && performance.now() < end; ) {
      await pause(20);
    }
  });
  assert.deepEqual(await left(), [{ record: ids[1] }]);
});

test("RFC 47 rule 1: the same command starts it in development, and says where it answers", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = { ...addressOf(name), APP__CORE__ENVIRONMENT: "development" };
  const { port, stderr, stdout, code } = await startAnywhere(app, variables);
  assert.deepEqual(
    [code, stdout.replace(/\d+\.\d(?= seconds\n$)/u, "1.4")],
    [0, `survey started\nhelpdesk is running at http://localhost:${port}, after 1.4 seconds\n`],
  );
  const [link = ""] = stderr.match(/(?<=\/\.try\/)[\w-]{43}(?=\n$)/u) ?? []; // Another one each time.
  assert.equal(
    stderr,
    `This app runs in development. It answers only this computer, and only through this link:
  http://localhost:${port}/.try/${link}
`,
  );
});

test("RFC 26 rule 1: too early, it says which command comes next, and starts no plugin", async (t) => {
  const early = await appAfter(t);
  assert.deepEqual(
    await start(early.app, { ...production, ...addressOf(early.name) }),
    failed(`error app.lock_missing
  The app has no lock file.
  Where: ${join(early.app, "plugins.lock.json")}
  Fix: lock the app, and commit the file. The command: "${program} resolve".
`),
  );
  const planless = await appAfter(t, "resolve");
  assert.deepEqual(
    await start(planless.app, { ...production, ...addressOf(planless.name) }),
    failed(`error migration.missing
  The schema of the app differs from its last finished migration.
  Where: migrations
  Fix: Plan a migration and finish it. The command: "${program} migrate plan".
`),
  );
  const empty = await appAfter(t, "resolve", "migrate");
  assert.deepEqual(
    await start(empty.app, { ...production, ...addressOf(empty.name) }),
    waiting(`waiting migration.not_applied
  This database does not have all migrations of this release yet.
  Where: ${empty.file}
  Fix: Expand the database with the files of this release. The command: "${program} migrate expand".
`),
  );
});

const unavailable = (reason = "") =>
  waiting(`waiting database.unavailable
  The database cannot be used now, so no plugin was started.${reason}
  Where: settings["core"]
  Fix: check that it runs, and that "databaseHost", "databasePort", "databaseName", "databaseUser", "databasePassword" and "databaseTls" are right.
`);

test("(S) RFC 26 rule 1: without the database it waits, and nothing says the account or the password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = { ...production, ...addressOf(name) };
  const refused = ` The reason has the code ${{ postgres: "28P01", mariadb: "1045" }[engine]}.`;
  assert.deepEqual(
    await start(app, { ...variables, DB_PASSWORD: "geheim-1" }),
    unavailable(refused),
    "a wrong password",
  );
  assert.deepEqual(await start(app, { ...variables, APP__CORE__DATABASE_PORT: "1" }), unavailable(), "no server");
  const { port: cut } = await line(t, (_, close) => close());
  assert.deepEqual(await start(app, { ...variables, ...addressOf(name, cut) }), unavailable(), "a lost connection");
});

/** The worker says it once when its connection broke in the middle of a question. */
const notTaken = {
  ...{ level: "warn", event: "job.not_taken", release: files["package.json"].version, error: { at: "not known" } },
};
/** What the app wrote behind the line that it runs, without the times. The password is looked for in all that it wrote. */
async function entriesOf(app: string, variables: Record<string, string>, whileRunning: () => void | Promise<void>) {
  const { code, stdout: all, stderr } = await startAnywhere(app, { ...production, ...variables }, whileRunning);
  const stdout = all.slice(all.indexOf("\n") + 1); // The first line is the entry that the app listens.
  assert.ok(!`${all}${stderr}`.includes(password), "it shows the password");
  assert.ok(stdout.startsWith(running.stdout), stdout);
  assert.deepEqual({ code, stderr }, { code: 0, stderr: "" });
  const lines = stdout.slice(running.stdout.length).split("\n").filter(Boolean);
  return lines.map((text) => {
    const { time, ...entry } = JSON.parse(text);
    assert.equal(typeof time, "string");
    return entry;
  });
}

test("(S) a connection that is lost while the app runs shows no password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const { port: at, cut } = await line(t);
  // At any moment. Whether the worker is asking something just then is chance.
  const entries = await entriesOf(app, addressOf(name, at), cut);
  assert.deepEqual(entries, entries.length === 0 ? [] : [notTaken]);

  let isUp = false;
  const asked = Promise.withResolvers<void>();
  const { port: aimed } = await line(t, (sent, cutAll) => {
    if (isUp && sent.includes("sys_job")) {
      cutAll();
      asked.resolve();
    }
  });
  const inTheMiddle = await entriesOf(app, addressOf(name, aimed), async () => {
    isUp = true;
    await asked.promise;
  });
  assert.deepEqual(inTheMiddle, [notTaken]);
});

test("RFC 26 rule 2: it goes on until it is stopped, so there is no --json", (t) => {
  assert.deepEqual(run(folderWith(t, files), "start", "--json"), {
    ...{ status: 2, stderr: "" },
    stdout: `error cli.unknown_option
  There is no option "--json" here.
  Where: command line
  Fix: "${program} start --help" names all options.
`,
  });
});
