// An app with a database, as a process of its own (RFC 20 rules 36, 38, 42 and 45). Nothing here sends a signal: the code
// of the app calls the listeners for it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { type TestContext, test } from "node:test";
import { makeTestDatabase, readHistory, type Table } from "@unpublished/database";
import { atEnd } from "../support/at-end.ts";
import { appWith, example, migrated, production } from "../support/example-app.ts";
import { databaseWithJournal } from "../support/newer-release.ts";
import { freePort } from "../support/started-app.ts";
import { engine, first, server, setup, watched } from "../support/watched-server.ts";

const plugin = (body: string) => ({
  "package.json": { type: "module", version: "2027.1.3" },
  "node_modules/survey/package.json": { type: "module" },
  "node_modules/survey/plugin.manifest.json": { format: 1, framework: "~0.0.0", key: "survey", module: "./index.js" },
  "node_modules/survey/index.js": `export default { key: "survey", ${body} };`,
});
const appOf = async (body: string) =>
  migrated(await appWith({ ...example, ...plugin(body), "app.config.json": { app: "helpdesk", plugins: ["survey"] } }));
const says = (word: string) => `console.log("${word}");`;
const signal = 'process.emit("SIGTERM");';

/** One with nothing of the app in it. */
async function emptyDatabase(t: TestContext, tables: readonly Table[] = []): Promise<string> {
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, tables);
  atEnd(t, remove);
  return name;
}
async function historyOf(app: string) {
  const read = await readHistory(app);
  assert.ok(read.ok);
  return read.history;
}

/** It says that it uses the release, takes old rows away, and at the end its own. */
const rowIsGone = [
  ...["INSERT INTO sys_process", "DELETE FROM sys_process WHERE seen_at"],
  "DELETE FROM sys_process WHERE id",
];

interface Start {
  readonly port: number;
  readonly name: string;
  readonly user?: string;
  readonly password?: string;
  /** In place of the settings for production. */
  readonly environment?: Record<string, string>;
  /** Code that runs before the app. */
  readonly before?: string;
  /** Gets what the app wrote until now, each time that it wrote while it waits. */
  readonly onWaiting?: (stderr: string, stop: () => void) => void;
}
async function run(app: string, start: Start) {
  const {
    port,
    name,
    user = server.user,
    password = server.password,
    before = "",
    onWaiting = (_: string, stop) => stop(),
  } = start;
  const { environment = { ...production, APP__CORE__PORT: String(await freePort()) } } = start;
  // Told that it waits, the test asks it to stop.
  const stop = `process.stdin.once("data", () => { ${signal} });`;
  const script = `import { runApp } from "@unpublished/runtime"; ${stop} ${before} await runApp(process.argv[1]);`;
  const began = performance.now();
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: {
      APP__CORE__JOB_PLACES: "0", // What the worker asks has tests of its own, and would come at any time here.
      ...{ ...process.env, ...environment },
      ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_NAME: name },
      ...{ APP__CORE__DATABASE_PORT: String(port), APP__CORE__DATABASE_USER: user },
      ...{ APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD", DB_PASSWORD: password, APP__CORE__DATABASE_TLS: "false" },
    },
    timeout: 20_000,
  });
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (data) => {
    output.stdout += data;
  });
  child.stderr.on("data", (data) => {
    output.stderr += data;
    if (output.stderr.includes("waiting ")) {
      onWaiting(output.stderr, () => child.stdin.end("stop"));
    }
  });
  const [status] = await once(child, "close");
  const lines = output.stdout.split("\n").filter((line) => line !== "");
  const told = lines.map((line) => (line.startsWith("{") ? JSON.parse(line).event : line));
  return { status, told, stderr: output.stderr, seconds: (performance.now() - began) / 1000 };
}

test(`${engine}: RFC 20 rules 36, 37 and 39: without its migrations, it waits, no plugin starts, and nothing is written`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const { seen, changes, port } = await watched(t, server);
  const { status, told, stderr, seconds } = await run(app, { port, name: await emptyDatabase(t) });
  const [file] = (await historyOf(app)).finished;
  const notApplied = `waiting migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/${file?.name}.json
  Fix: Expand the database with the files of this release.
`;
  assert.deepEqual([status, told, stderr], [0, ["database.waiting", "stop.done"], notApplied]);
  assert.ok(seconds < 15, `${seconds} s`);
  assert.deepEqual(changes(), []);
  assert.deepEqual([seen.opened, seen.open], [1, 0]);
});

// On MariaDB, such an account does not even get in, and that looked like a wrong password.
test(`${engine}: an account that gets its rights with the first migration is told that this one is missing`, async (t) => {
  const app = await appOf("");
  const { port } = await watched(t, server);
  const { name, remove, send } = await makeTestDatabase({ ...setup, name: first }, []);
  const [user, password] = [`newcomer_${randomBytes(4).toString("hex")}`, randomBytes(12).toString("hex")];
  const create = { postgres: `ROLE ${user} LOGIN PASSWORD`, mariadb: `USER ${user} IDENTIFIED BY` }[engine];
  await send(`CREATE ${create} '${password}'`);
  atEnd(t, () => send(`DROP USER ${user}`).finally(remove));
  const { status, told, stderr } = await run(app, { port, name, user, password });
  assert.deepEqual([status, told], [0, ["database.waiting", "stop.done"]]);
  assert.match(stderr, /^waiting migration\.not_applied\n/u);
  assert.match(stderr, /Fix: Expand the database with the files of this release\.\n$/u);
});

test(`${engine}: RFC 20 rule 38: on a database of a newer release, no plugin starts, and its own row is gone`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const { seen, processes, port } = await watched(t, server);
  const { name, contractNewer } = await databaseWithJournal(t, app);
  await contractNewer();
  const { status, told, stderr } = await run(app, { port, name });
  assert.deepEqual(processes(), rowIsGone);
  assert.deepEqual([status, told, stderr.split("\n", 1)], [1, ["run.problem"], ["error migration.release_too_old"]]);
  assert.deepEqual(seen, { opened: 1, open: 0, goodbyes: 1 });
});
