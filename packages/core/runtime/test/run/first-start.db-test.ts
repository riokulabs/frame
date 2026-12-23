// An app with a database, as a process of its own (RFC 20 rules 36, 38, 42 and 45). Nothing here sends a signal: the code
// of the app calls the listeners for it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import {
  type DatabaseOptions,
  expand,
  makeTestDatabase,
  openDatabase,
  readHistory,
  type Table,
  tablesOf,
} from "@unpublished/database";
import { readModel } from "@unpublished/runtime";
import { appWith, example, migrated, production } from "../support/example-app.ts";

interface Server {
  readonly engine: DatabaseOptions["engine"];
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
}
const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
const server: Server = JSON.parse(given);
const { engine } = server;
/** The database that each server has from the beginning. */
const first = { postgres: "postgres", mariadb: "mysql" }[engine];
/** The last message of a client before it goes. Without it, the connection was only cut. */
const goodbye = { postgres: Buffer.from([0x58, 0, 0, 0, 4]), mariadb: Buffer.from([1, 0, 0, 0, 1]) }[engine];
/** How long the message is that begins at `at`. The first one to PostgreSQL has no letter in front. */
const lengthAt = {
  postgres: (sent: Buffer, at: number) => (at === 0 ? sent.readInt32BE(0) : 1 + sent.readInt32BE(at + 1)),
  mariadb: (sent: Buffer, at: number) => 4 + sent.readUIntLE(at, 3),
}[engine];
/** Several messages can arrive as one piece: MariaDB gets one that needs no answer right before the goodbye. */
function saidGoodbye(sent: Buffer): boolean {
  let at = 0;
  while (at + goodbye.length < sent.length) {
    at += lengthAt(sent, at);
  }
  return sent.subarray(at).equals(goodbye);
}

const plugin = (body: string) => ({
  "package.json": { type: "module" },
  "node_modules/survey/package.json": { type: "module" },
  "node_modules/survey/plugin.manifest.json": { format: 1, key: "survey", module: "./index.js" },
  "node_modules/survey/index.js": `export default { key: "survey", ${body} };`,
});
const appOf = async (body: string) =>
  migrated(await appWith({ ...example, ...plugin(body), "app.config.json": { app: "helpdesk", plugins: ["survey"] } }));
const says = (word: string) => `console.log("${word}");`;
const signal = 'process.emit("SIGTERM");';

/** Between the app and the server. It sees each connection, whether the client said goodbye, and what it sent. */
async function watched(t: TestContext, target?: Server) {
  const seen = { opened: 0, open: 0, goodbyes: 0 };
  const sent: Buffer[] = [];
  const sockets = new Set<Socket>();
  const between = createServer((client) => {
    seen.opened += 1;
    seen.open += 1;
    sockets.add(client);
    const own: Buffer[] = [];
    client.on("data", (data: Buffer) => {
      own.push(data);
      sent.push(data);
    });
    client
      .on("error", () => {})
      .on("close", () => {
        seen.open -= 1;
        seen.goodbyes += saidGoodbye(Buffer.concat(own)) ? 1 : 0;
      });
    if (target !== undefined) {
      const real = connect(target.port, target.host);
      sockets.add(real);
      real.on("error", () => {}).on("close", () => client.destroy());
      client.on("close", () => real.destroy());
      client.pipe(real).pipe(client);
    }
  });
  between.listen(0, "127.0.0.1");
  await once(between, "listening");
  t.after(() => {
    between.close();
    for (const socket of sockets) {
      socket.destroy();
    }
  });
  // No boundary in front: the length of a message stands there, and can look like a letter.
  const changes = () =>
    Buffer.concat(sent)
      .toString("latin1")
      .match(/(?:CREATE|ALTER|DROP) \w+|(?:INSERT INTO|DELETE FROM|UPDATE) \w+(?= SET| WHERE| \()/gi) ?? [];
  return { seen, changes, port: (between.address() as AddressInfo).port };
}

const { host, port: serverPort, user, password } = server;
const setup = { engine, host, port: serverPort, user, password: { reveal: () => password }, tls: false } as const;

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
  ]);
  const database = await openDatabase({ ...setup, name });
  const workspace = "019b0000-0000-7000-8000-00000000000a";
  const [own] = (await historyOf(app)).finished;
  await database.transaction(workspace, async (session) => {
    const line = { workspace_id: workspace, started_at: "2026-01-01 00:00:00", finished_at: "2026-01-01 00:00:00" };
    await session.run(
      session.build.insertInto("sys_migration").values([
        { ...line, migration: own?.migration.hash, part: "expand", step: "end", name: own?.name },
        { ...line, migration: "sha256:newer", part: "contract", step: "begin", name: "20270101000000-newer" },
      ]),
    );
  });
  await database.close();
  return name;
}

interface Start {
  readonly port: number;
  readonly name: string;
  readonly password?: string;
  /** Code that runs before the app. */
  readonly before?: string;
}
async function run(app: string, { port, name, password = server.password, before = "" }: Start) {
  const script = `import { runApp } from "@unpublished/runtime"; ${before} await runApp(process.argv[1]);`;
  const began = performance.now();
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: {
      ...{ ...process.env, ...production },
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
  });
  const [status] = await once(child, "close");
  return { status, ...output, seconds: (performance.now() - began) / 1000 };
}
const unavailable = `error database.unavailable
  The database cannot be used now, so no plugin was started.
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
  assert.deepEqual([status, stdout, stderr], [0, "started\nhelpdesk is running\nstopped\n", ""]);
  assert.deepEqual(seen, { opened: 1, open: 0, goodbyes: 1 });
  // It says that it uses this release, takes old rows away, and withdraws its own at the end.
  assert.deepEqual(changes(), ["INSERT INTO sys_process", "DELETE FROM sys_process", "DELETE FROM sys_process"]);
});

test(`${engine}: RFC 20 rule 45: it is also closed after a plugin that failed, at its start or later`, async (t) => {
  for (const [body, code] of [
    ['start() { throw new Error("enough"); }', "plugin.start_failed"],
    ['start() { setTimeout(() => { throw new Error("enough"); }, 100); }', "app.uncaught_error"],
  ] as const) {
    const app = await appOf(body);
    const { seen, port } = await watched(t, server);
    const { status, stderr } = await run(app, { port, name: await databaseFor(t, app) });
    assert.deepEqual([status, stderr.split("\n", 1)], [1, [`error ${code}`]]);
    assert.deepEqual(seen, { opened: 1, open: 0, goodbyes: 1 }, code);
  }
});

test(`${engine}: RFC 20 rule 38: without a database that can be used, no plugin starts, and nothing secret is shown`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const name = await databaseFor(t, app);
  const real = await watched(t, server);
  const silent = await watched(t);
  const gone = createServer().listen(0, "127.0.0.1");
  await once(gone, "listening");
  const { port: closed } = gone.address() as AddressInfo;
  gone.close();
  await once(gone, "close");
  for (const [what, start] of Object.entries({
    "a wrong password": { port: real.port, name, password: "hunter2" },
    "no such database": { port: real.port, name: "nowhere" },
    "no server": { port: closed, name },
    "a server that never answers": { port: silent.port, name },
  })) {
    const { status, stdout, stderr, seconds } = await run(app, start);
    assert.deepEqual([status, stdout, stderr], [1, "", unavailable], what);
    assert.ok(seconds < 15, `${what}: ${seconds} s`);
  }
  assert.deepEqual([real.seen.open, silent.seen.open], [0, 0]);
});

test(`${engine}: RFC 20 rules 36 and 39: without its migrations, no plugin starts, and nothing is written`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const { seen, changes, port } = await watched(t, server);
  const { status, stdout, stderr, seconds } = await run(app, { port, name: await emptyDatabase(t) });
  const [file] = (await historyOf(app)).finished;
  const notApplied = `error migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/${file?.name}.json
  Fix: Expand the database with the files of this release.
`;
  assert.deepEqual([status, stdout, stderr], [1, "", notApplied]);
  assert.ok(seconds < 15, `${seconds} s`);
  assert.deepEqual(changes(), []);
  assert.deepEqual(seen, { opened: 1, open: 0, goodbyes: 1 });
});

test(`${engine}: RFC 20 rule 38: on a database of a newer release, no plugin starts`, async (t) => {
  const app = await appOf(`start() { ${says("started")} }`);
  const { seen, port } = await watched(t, server);
  const { status, stdout, stderr } = await run(app, { port, name: await newerDatabase(t, app) });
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
  const { status, stdout } = await run(app, { port, name: "helpdesk" });
  assert.deepEqual([status, stdout, seen.opened], [0, "helpdesk is running\n", 0]);
});
