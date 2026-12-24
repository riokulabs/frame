// `start` on each server: the real program, as a process of its own (RFC 26 rules 1, 2 and 48, RFC 47 rule 1). Nothing here
// sends a signal: the program calls its own listener for it when a test writes to its input.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type DatabaseOptions,
  expand,
  finishMigration,
  makeTestDatabase,
  planMigration,
  readHistory,
} from "@unpublished/database";
import { lockApp } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";
import { program } from "../src/program.ts";
import { folderWith, run } from "./support/program.ts";

const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
interface Server extends Pick<DatabaseOptions, "engine" | "host" | "user"> {
  readonly port: number;
  readonly password: string;
}
const { engine, host, port, user, password }: Server = JSON.parse(given);
const setup = { engine, host, port, user, tls: false, password: { reveal: () => password } } as const;

const files = {
  "package.json": { version: "2027.1.3" },
  "app.config.json": { app: "helpdesk", plugins: ["survey"] },
  "node_modules/survey/package.json": { type: "module" },
  "node_modules/survey/plugin.manifest.json": { format: 1, key: "survey", module: "./index.js" },
  "schema/customer.json": {
    ...{ format: 1, id: "col_customer", name: "customer", plural: "customers", scope: "workspace" },
    fields: [{ id: "fld_name", name: "name", type: "string", personal: true }],
  },
};
type Step = "resolve" | "migrate" | "expand";

/** An app and an empty database, with what was done to them by then. */
async function appAfter(t: TestContext, ...steps: readonly Step[]) {
  const app = folderWith(t, files);
  writeFileSync(
    join(app, "node_modules/survey/index.js"),
    `export default { key: "survey", start() { console.log("survey started"); } };`,
  );
  const { name, remove } = await makeTestDatabase({
    ...setup,
    name: { postgres: "postgres", mariadb: "mysql" }[engine],
  });
  t.after(remove);
  if (steps.includes("resolve")) {
    assert.ok((await lockApp(app)).ok);
  }
  let file = "";
  if (steps.includes("migrate")) {
    const read = await readModel(app);
    assert.ok(read.ok && (await planMigration(app, read.value.model, read.value.packages)).ok);
    const finished = await finishMigration(app, { slug: "first" });
    assert.ok(finished.ok);
    file = finished.file;
  }
  if (steps.includes("expand")) {
    const read = await readHistory(app);
    assert.ok(read.ok && (await expand({ database: { ...setup, name }, history: read.history })).ok);
  }
  return { app, name, file };
}

/** Between the program and the server. `isCut` closes each connection as soon as the program sends something. */
async function line(t: TestContext, isCut = false) {
  const open = new Set<Socket>();
  const between = createServer((client) => {
    const real = connect(port, host);
    for (const [one, other] of [
      [client, real],
      [real, client],
    ] as const) {
      open.add(one);
      one
        .on("error", () => {})
        .on("close", () => {
          open.delete(one);
          other.destroy();
        });
    }
    if (isCut) {
      client.once("data", () => client.destroy());
    } else {
      client.pipe(real).pipe(client);
    }
  });
  await once(between.listen(0, "127.0.0.1"), "listening");
  const cut = () => {
    for (const socket of open) {
      socket.destroy();
    }
  };
  t.after(() => {
    between.close();
    cut();
  });
  return { port: (between.address() as AddressInfo).port, cut };
}

/** On a server: in development, the window has a link that is another one each time. */
const production = {
  ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
  ...{ APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "a key for these tests alone, long" },
};
async function freePort(): Promise<string> {
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const { port: found } = free.address() as AddressInfo;
  free.close();
  await once(free, "close");
  return String(found);
}
const addressOf = (name: string, at = port): Record<string, string> => ({
  ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_NAME: name },
  ...{ APP__CORE__DATABASE_PORT: String(at), APP__CORE__DATABASE_USER: user, APP__CORE__DATABASE_TLS: "false" },
  ...{ APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD", DB_PASSWORD: password },
});

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const listener = `process.stdin.once("data", () => process.emit("SIGTERM")).unref();`;
/** Once the app runs, `whileRunning` is called. Then, or once it waits, the program gets what a server sends to stop it. */
async function start(app: string, variables: Readonly<Record<string, string>>, whileRunning = () => {}) {
  const hook = `data:text/javascript,${encodeURIComponent(listener)}`;
  const child = spawn(process.execPath, ["--import", hook, main, "start"], {
    cwd: app,
    env: variables,
    timeout: 20_000,
  });
  const output = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
      if (output.stdout.endsWith("is running\n") && !child.stdin.writableEnded) {
        whileRunning();
        child.stdin.end("stop");
      } else if (/^waiting .*\n {2}Fix: .*\n$/su.test(output.stderr) && !child.stdin.writableEnded) {
        child.stdin.end("stop");
      }
    });
  }
  child.stdin.on("error", () => {}); // It may have ended.
  const [code] = await once(child, "close");
  return { code, ...output };
}
const failed = (stderr: string) => ({ code: 1, stdout: "", stderr });
const waiting = (stderr: string) => ({ code: 0, stdout: "", stderr });
const running = { code: 0, stdout: "survey started\nhelpdesk is running\n", stderr: "" };
/** In production, the first line is the entry of the log that it listens. */
async function startOnServer(app: string, variables: Readonly<Record<string, string>>, whileRunning?: () => void) {
  const APP__CORE__PORT = await freePort();
  const { stdout, ...rest } = await start(app, { ...production, ...variables, APP__CORE__PORT }, whileRunning);
  const [entry = "", ...lines] = stdout.split("\n");
  const { event, values } = JSON.parse(entry);
  assert.deepEqual([event, values], ["server.listening", { port: Number(APP__CORE__PORT) }]);
  return { ...rest, stdout: lines.join("\n") };
}

test("RFC 26 rule 1: it starts the app, never asks for the password for migrations, and a stop is no failure", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const migration = {
    APP__CORE__DATABASE_MIGRATION_USER: "owner",
    APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:NOWHERE",
  };
  assert.deepEqual(await startOnServer(app, { ...addressOf(name), ...migration }), running);
});

test("RFC 47 rule 1: the same command starts it in development", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = { ...addressOf(name), APP__CORE__ENVIRONMENT: "development", APP__CORE__PORT: await freePort() };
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
  const { port: cut } = await line(t, true);
  assert.deepEqual(await start(app, { ...variables, ...addressOf(name, cut) }), unavailable(), "a lost connection");
});

test("(S) RFC 26 rule 1: a connection that is lost while the app runs shows no password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const { port: at, cut } = await line(t);
  assert.deepEqual(await startOnServer(app, addressOf(name, at), cut), running);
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
