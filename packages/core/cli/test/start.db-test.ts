// `start` on each server: the real program, as a process of its own (RFC 26 rules 1, 2 and 48, RFC 47 rule 1). Nothing here
// sends a signal: the program calls its own listener for it when a test writes to its input.
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { program } from "../src/program.ts";
import { addressOf, appAfter, engine, files, line } from "./support/database-app.ts";
import { folderWith, run } from "./support/program.ts";
import { production, running, start } from "./support/starting.ts";

const failed = (stderr: string) => ({ code: 1, stdout: "", stderr });
const waiting = (stderr: string) => ({ code: 0, stdout: "", stderr });

test("RFC 26 rule 1: it starts the app, never asks for the password for migrations, and a stop is no failure", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const migration = {
    APP__CORE__DATABASE_MIGRATION_USER: "owner",
    APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:NOWHERE",
  };
  assert.deepEqual(await start(app, { ...production, ...addressOf(name), ...migration }), running);
});

test("RFC 47 rule 1: the same command starts it in development", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = { ...addressOf(name), APP__CORE__ENVIRONMENT: "development", APP__CORE__PORT: "" };
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  variables.APP__CORE__PORT = String((free.address() as AddressInfo).port);
  free.close();
  await once(free, "close");
  const { stderr, ...rest } = await start(app, variables);
  assert.deepEqual(rest, { code: running.code, stdout: running.stdout });
  const [link = ""] = stderr.match(/(?<=\/\.try\/)[\w-]{43}(?=\n$)/u) ?? []; // Another one each time.
  assert.equal(
    stderr,
    `This app runs in development. It answers only this computer, and only through this link:
  http://localhost:${variables.APP__CORE__PORT}/.try/${link}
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

test("(S) RFC 26 rule 1: a connection that is lost while the app runs shows no password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const { port: at, cut } = await line(t);
  assert.deepEqual(await start(app, { ...production, ...addressOf(name, at) }, cut), running);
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
