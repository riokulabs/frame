// An app with a database, as a process of its own (RFC 20 rules 36, 38, 42 and 45). Nothing here sends a signal: the code
// of the app calls the listeners for it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { expand, makeTestDatabase, openDatabase, readHistory, type Table, tablesOf } from "@unpublished/database";
import { readModel } from "@unpublished/runtime";
import { appWith, example, listening, migrated, production } from "../support/example-app.ts";
import { development, freePort, isRunning, plainStart } from "../support/started-app.ts";
import { engine, first, server, setup, watched } from "../support/watched-server.ts";

const plugin = (body: string) => ({
  "package.json": { type: "module", version: "2027.1.3" },
  "node_modules/survey/package.json": { type: "module" },
  "node_modules/survey/plugin.manifest.json": { format: 1, key: "survey", module: "./index.js" },
  "node_modules/survey/index.js": `export default { key: "survey", ${body} };`,
});
const appOf = async (body: string) =>
  migrated(await appWith({ ...example, ...plugin(body), "app.config.json": { app: "helpdesk", plugins: ["survey"] } }));
const says = (word: string) => `console.log("${word}");`;
const signal = 'process.emit("SIGTERM");';

/** One with nothing of the app in it. */
async function emptyDatabase(t: TestContext, tables: readonly Table[] = []): Promise<string> {
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, tables);
  t.after(remove);
  return name;
}
async function historyOf(app: string) {
  const read = await readHistory(app);
  assert.ok(read.ok);
  return read.history;
}
/** One that has the migrations of the app. */
async function databaseFor(t: TestContext, app: string): Promise<string> {
  const name = await emptyDatabase(t);
  const outcome = await expand({ database: { ...setup, name }, history: await historyOf(app) });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return name;
}

/** One that was changed for a newer release. A session writes only to tables with a workspace, so this one has it too. */
async function newerDatabase(t: TestContext, app: string): Promise<string> {
  const read = await readModel(app);
  assert.ok(read.ok);
  const made = tablesOf(engine, read.value.model);
  assert.ok(made.ok);
  const customer = made.tables.find(({ name }) => name === "customer");
  const like = (name: string, column: string) => {
    const found = customer?.columns.find((one) => one.name === column);
    assert.ok(found);
    return { name, form: found.form, type: found.type, required: false };
  };
  const columns = [
    like("workspace_id", "workspace_id"),
    ...["migration", "part", "step", "name"].map((name) => like(name, "name")),
    ...["started_at", "finished_at"].map((name) => like(name, "created_at")),
  ];
  const name = await emptyDatabase(t, [
    { name: "sys_migration", collection: { owner: "core", id: "sys_migration" }, columns, keys: [] },
    {
      ...{ name: "sys_process", collection: { owner: "core", id: "sys_process" } },
      columns: [like("id", "id"), like("migration", "name"), like("seen_at", "created_at")],
      keys: [{ kind: "pk", name: "pk_sys_process", columns: ["id"] }],
    },
  ]);
  const database = await openDatabase({ ...setup, name });
  const workspace = "019b0000-0000-7000-8000-00000000000a";
  const [own] = (await historyOf(app)).finished;
  await database.transaction(workspace, async (session) => {
    const line = { workspace_id: workspace, started_at: "2026-01-01 00:00:00", finished_at: "2026-01-01 00:00:00" };
    await session.run(
      session.build.insertInto("sys_migration").values([
        { ...line, migration: own?.migration.hash, part: "expand", step: "end", name: own?.name },
        { ...line, migration: "sha256:newer", part: "contract", step: "end", name: "20270101000000-newer" },
      ]),
    );
  });
  await database.close();
  return name;
}

/** It says that it uses the release, takes old rows away, and at the end its own. */
const rowIsGone = [
  ...["INSERT INTO sys_process", "DELETE FROM sys_process WHERE seen_at"],
  "DELETE FROM sys_process WHERE id",
];

interface Start {
  readonly port: number;
  readonly name: string;
  readonly password?: string;
  /** In place of the settings for production. */
  readonly environment?: Record<string, string>;
  /** Code that runs before the app. */
  readonly before?: string;
  /** Gets what the app wrote until now, each time that it wrote while it waits. */
  readonly onWaiting?: (stderr: string, stop: () => void) => void;
}
async function run(app: string, start: Start) {
  const { port, name, password = server.password, before = "", onWaiting = (_: string, stop) => stop() } = start;
  const { environment = { ...production, APP__CORE__PORT: String(await freePort()) } } = start;
  // Told that it waits, the test asks it to stop.
  const stop = `process.stdin.once("data", () => { ${signal} });`;
  const script = `import { runApp } from "@unpublished/runtime"; ${stop} ${before} await runApp(process.argv[1]);`;
  const began = performance.now();
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: {
      ...{ ...process.env, ...environment },
      ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_NAME: name },
      ...{ APP__CORE__DATABASE_PORT: String(port), APP__CORE__DATABASE_USER: server.user },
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
  return { status, ...output, seconds: (performance.now() - began) / 1000 };
}
const unavailable = (code?: string | number) => `waiting database.unavailable
  The database cannot be used now, so no plugin was started.${code === undefined ? "" : ` The reason has the code ${code}.`}
  Where: settings["core"]
  Fix: check that it runs, and that "databaseHost", "databasePort", "databaseName", "databaseUser", "databasePassword" and "databaseTls" are right.
`;

test(`${engine}: RFC 20 rule 45: the database is open until the last plugin has stopped, and is then closed`, async (t) => {
  const app = await appOf(
    `start() { ${says("started")} setTimeout(() => { ${signal} }, 100); },
     async stop() { await new Promise((resolve) => setTimeout(resolve, 200)); ${says("stopped")} }`,
  );
  const { seen, changes, port } = await watched(t, server);
  const { status, stdout, stderr } = await run(app, { port, name: await databaseFor(t, app) });
  assert.deepEqual([status, listening(stdout).rest, stderr], [0, "started\nhelpdesk is running\nstopped\n", ""]);
  assert.deepEqual(seen, { opened: 2, open: 0, goodbyes: 2 }); // One of them makes the workspace.
  // It says that it uses this release, takes old rows away, makes the workspace, and withdraws its own row at the end.
  assert.deepEqual(changes(), [
    ...["INSERT INTO sys_process", "DELETE FROM sys_process", "INSERT INTO sys_directory", "INSERT INTO sys_workspace"],
    "DELETE FROM sys_process",
  ]);
});

test(`${engine}: RFC 20 rule 45: it is also closed after a plugin that failed, at its start or later`, async (t) => {
  for (const [body, code] of [
    ['start() { throw new Error("enough"); }', "plugin.start_failed"],
    ['start() { setTimeout(() => { throw new Error("enough"); }, 100); }', "app.uncaught_error"],
  ] as const) {
    const app = await appOf(body);
    const { seen, port } = await watched(t, server);
    const { status, stderr } = await run(app, { port, name: await databaseFor(t, app) });
    assert.ok(stderr.startsWith(`error ${code}\n`), stderr);
    assert.equal(status, 1);
    assert.deepEqual(seen, { opened: 2, open: 0, goodbyes: 2 }, code);
  }
});

test(`${engine}: RFC 20 rules 37 to 40: without a database that can be used, it waits, starts no plugin, and shows nothing secret`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const name = await databaseFor(t, app);
  const real = await watched(t, server);
  const silent = await watched(t);
  const gone = createServer().listen(0, "127.0.0.1");
  await once(gone, "listening");
  const { port: closed } = gone.address() as AddressInfo;
  gone.close();
  await once(gone, "close");
  const codes = { postgres: ["28P01", "3D000"], mariadb: [1045, 1049] }[engine];
  for (const [what, code, start] of [
    ["a wrong password", codes[0], { port: real.port, name, password: "hunter2" }],
    ["no such database", codes[1], { port: real.port, name: "nowhere" }],
    ["no server", undefined, { port: closed, name }],
    ["a server that never answers", undefined, { port: silent.port, name }],
  ] as const) {
    const { status, stdout, stderr, seconds } = await run(app, start);
    assert.deepEqual([status, stdout, stderr], [0, "", unavailable(code)], what);
    assert.ok(seconds < 15, `${what}: ${seconds} s`);
  }
  assert.deepEqual([real.seen.open, silent.seen.open], [0, 0]);
});

test(`${engine}: RFC 20 rules 36, 37 and 39: without its migrations, it waits, no plugin starts, and nothing is written`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const { seen, changes, port } = await watched(t, server);
  const { status, stdout, stderr, seconds } = await run(app, { port, name: await emptyDatabase(t) });
  const [file] = (await historyOf(app)).finished;
  const notApplied = `waiting migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/${file?.name}.json
  Fix: Expand the database with the files of this release.
`;
  assert.deepEqual([status, stdout, stderr], [0, "", notApplied]);
  assert.ok(seconds < 15, `${seconds} s`);
  assert.deepEqual(changes(), []);
  assert.deepEqual([seen.opened, seen.open], [1, 0]);
});

// The pauses are the real ones, so this one takes 3 to 7 seconds. No other test shows that all of it goes on by itself.
test(`${engine}: S-014.2 the app comes first, then its database, then the migration, and it starts by itself, with one key`, async (t) => {
  const app = await appOf(`start() { ${says("started")} setTimeout(() => { ${signal} }, 100); }`);
  await writeFile(join(app, ".run"), ""); // So the key cannot be kept, and each new one would bring another warning.
  const name = await emptyDatabase(t);
  const line = createServer((client) => {
    const real = connect(server.port, server.host);
    client.on("error", () => {}).on("close", () => real.destroy());
    real.on("error", () => {}).on("close", () => client.destroy());
    client.pipe(real).pipe(client);
  });
  const port = await freePort();
  t.after(() => line.close());
  const steps: string[] = [];
  const history = await historyOf(app);
  const { status, stdout, stderr } = await run(app, {
    // A port of its own, because the same test runs on the other server at the same time.
    ...{ port, name, environment: { ...development, APP__CORE__PORT: String(await freePort()) } },
    onWaiting(text) {
      const last = text.match(/^waiting \S+$/gmu)?.at(-1) ?? "";
      if (last !== steps.at(-1)) {
        steps.push(last);
        if (last === "waiting database.unavailable") {
          line.listen(port, "127.0.0.1");
        } else {
          void expand({ database: { ...setup, name }, history });
        }
      }
    },
  });
  assert.deepEqual(stderr.match(/^(?:warning|waiting|error) \S+$/gmu), [
    "warning security.key_not_kept",
    "waiting database.unavailable",
    "waiting migration.not_applied",
  ]);
  assert.deepEqual([status, plainStart(stdout)], [0, `started\n${isRunning}`]);
});

test(`${engine}: RFC 20 rule 38: on a database of a newer release, no plugin starts, and its own row is gone`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const { seen, processes, port } = await watched(t, server);
  const { status, stdout, stderr } = await run(app, { port, name: await newerDatabase(t, app) });
  assert.deepEqual(processes(), rowIsGone);
  assert.deepEqual([status, stdout, stderr.split("\n", 1)], [1, "", ["error migration.release_too_old"]]);
  assert.deepEqual(seen, { opened: 1, open: 0, goodbyes: 1 });
});

test(`${engine}: RFC 11 rule 33: a signal while the database is being opened ends the process at once`, async (t) => {
  const { seen, port } = await watched(t);
  const app = await appOf(`start() { ${says("started")} }`);
  // As soon as the server has the connection, and long before the 5 seconds that opening may take.
  const before = `import { Socket } from "node:net"; const { connect } = Socket.prototype;
    Socket.prototype.connect = function (...given) { this.on("connect", () => { ${signal} }); return connect.apply(this, given); };`;
  const { status, stdout, stderr, seconds } = await run(app, { port, name: "helpdesk", before });
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
  assert.ok(seconds < 4, `${seconds} s`);
  assert.deepEqual([seen.opened, seen.open], [1, 0]);
});

test(`${engine}: RFC 20 rule 30: an app without a collection opens no database`, async (t) => {
  const { seen, port } = await watched(t);
  const body = `start() { setTimeout(() => { ${signal} }, 100); }`;
  const app = await appWith({ ...plugin(body), "app.config.json": { app: "helpdesk", plugins: ["survey"] } });
  const environment = { ...development, APP__CORE__PORT: String(await freePort()) };
  const { status, stdout } = await run(app, { port, name: "helpdesk", environment });
  assert.deepEqual([status, plainStart(stdout), seen.opened], [0, isRunning, 0]);
});
