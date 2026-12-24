// An app that listens, as a process of its own (RFC 36 rules 1 to 3 and 5, RFC 31 rules 11 to 14). Nothing here sends a
// signal: the code of the app calls the listeners for it, when this test writes to its input.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { type AddressInfo, connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { type TestContext, test } from "node:test";
import { expand, makeTestDatabase, openDatabase, openDirectory, readHistory } from "@unpublished/database";
import { appWith, example, migrated, notListening, production } from "../support/example-app.ts";
import { engine, first, server, setup, watched } from "../support/watched-server.ts";

/** Its plugin goes on with its start, and with its stop, when a line comes. The line between them stops the app. */
const patient = `async start() {
    this.lines = process.stdin.setEncoding("utf8")[Symbol.asyncIterator]();
    console.log("starting");
    await this.lines.next();
    this.asked = this.lines.next().then(() => process.emit("SIGTERM"));
  }, async stop() {
    console.log("stopping");
    await this.asked;
    await this.lines.next();
    process.stdin.destroy();
  }`;
const appOf = async (start: string, files: Readonly<Record<string, unknown>> = example) =>
  migrated(
    await appWith({
      ...files,
      "app.config.json": { app: "helpdesk", plugins: ["survey"] },
      "package.json": { type: "module" },
      "node_modules/survey/package.json": { type: "module" },
      "node_modules/survey/plugin.manifest.json": { format: 1, key: "survey", module: "./index.js" },
      "node_modules/survey/index.js": `export default { key: "survey", ${start} };`,
    }),
  );
const withoutCollections = { "app.config.json": {} };

/** Of a database that has the migrations of the app. All stand in one place, so the app can be in development. */
async function addressFor(t: TestContext, app: string) {
  const { name, remove } = await makeTestDatabase({ ...setup, name: first });
  t.after(remove);
  const read = await readHistory(app);
  assert.ok(read.ok);
  const outcome = await expand({ database: { ...setup, name }, history: read.history });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { seen, changes, port } = await watched(t, server);
  const variables = {
    ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_NAME: name },
    ...{ APP__CORE__DATABASE_PORT: String(port), APP__CORE__DATABASE_USER: server.user },
    ...{
      APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD",
      DB_PASSWORD: server.password,
      APP__CORE__DATABASE_TLS: "false",
    },
  };
  const workspaces = async () => {
    const directory = await openDirectory({ ...setup, name });
    return directory.list().finally(directory.close);
  };
  return { variables, seen, changes, workspaces, name };
}
/** It says that it uses this release, takes old rows away, and makes its workspace. At the end it withdraws its own. */
const announced = [
  ...["INSERT INTO sys_process", "DELETE FROM sys_process"],
  ...["INSERT INTO sys_directory", "INSERT INTO sys_workspace"],
];
const withdrawn = [...announced, "DELETE FROM sys_process"];

async function freePort(): Promise<number> {
  const taken = createServer().listen(0, "127.0.0.1");
  await once(taken, "listening");
  const { port } = taken.address() as AddressInfo;
  taken.close();
  await once(taken, "close");
  return port;
}

/** A process that runs the app. `said` waits until it wrote this text. */
function run(t: TestContext, app: string, port: number, variables: Readonly<Record<string, string>>) {
  const script = 'import { runApp } from "@unpublished/runtime"; await runApp(process.argv[1]);';
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: { PATH: process.env["PATH"], APP__CORE__PORT: String(port), ...variables },
    timeout: 20_000,
  });
  t.after(() => child.kill());
  const output = { stdout: "", stderr: "" };
  const ended = once(child, "close").then(([status]) => ({ status, ...output }));
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
    });
  }
  child.stdin.on("error", () => {}); // It may have ended.
  const said = async (text: string) => {
    while (!output.stdout.includes(text)) {
      await Promise.race([
        once(child.stdout, "data"),
        ended.then(() => assert.fail(`It ended: ${JSON.stringify(output)}`)),
      ]);
    }
  };
  return { output, ended, said, tell: () => child.stdin.write("on\n") };
}

async function get(port: number, path: string, headers: Readonly<Record<string, string>> = {}, method = "GET") {
  const asking = request({ host: "127.0.0.1", port, path, method, agent: false, headers });
  asking.end();
  const [response] = await once(asking, "response");
  let body = "";
  for await (const part of response.setEncoding("utf8")) {
    body += part;
  }
  return { status: response.statusCode, body, headers: response.headers };
}
/** Of somebody who asks for an address of the app, with the cookie of the link. */
async function codeFor(port: number, path: string, headers: Readonly<Record<string, string>>) {
  const { status, body } = await get(port, path, headers);
  return [status, JSON.parse(body).code];
}
/** What the system says to a connection. */
async function connected(host: string, port: number): Promise<string> {
  const socket = connect(port, host);
  return new Promise<string>((resolve) => {
    socket
      .on("connect", () => resolve("connected"))
      .on("error", (error) => {
        resolve("code" in error ? String(error.code) : error.message);
      });
  }).finally(() => socket.destroy());
}
const development = { APP__CORE__ENVIRONMENT: "development" };
const window = (port: number) =>
  new RegExp(
    "^This app runs in development\\. It answers only this computer, and only through this link:\\n" +
      `  http://localhost:${port}(/\\.try/[A-Za-z0-9_-]{43})\\n$`,
  );

test("in development an app listens before its plugins start, is ready once they run, and lets nobody in", async (t) => {
  for (const hasDatabase of [true, false]) {
    const app = await appOf(patient, hasDatabase ? example : withoutCollections);
    const { variables, seen, changes, workspaces } = await addressFor(t, app);
    const port = await freePort();
    const { output, ended, said, tell } = run(t, app, port, { ...development, ...(hasDatabase ? variables : {}) });
    await said("starting");
    assert.deepEqual(changes(), hasDatabase ? announced : []); // The database fits by then.
    const listed = (hasDatabase ? await workspaces() : []).map(({ name, state }) => [name, state]);
    assert.deepEqual(listed, hasDatabase ? [["default", "active"]] : []);
    const [, link = assert.fail(output.stderr)] = window(port).exec(output.stderr) ?? [];
    const readiness = async () => Object.values(await get(port, "/.ready")).slice(0, 2);
    assert.deepEqual(await readiness(), [503, "not ready"]);
    tell();
    await said("helpdesk is running\n");
    assert.deepEqual(await readiness(), [200, "ready"]);

    const cookie = String((await get(port, link)).headers["set-cookie"])
      .split(";", 1)
      .join();
    assert.deepEqual(await codeFor(port, "/api/tickets", { cookie }), [404, "request.unknown_address"]);
    for (const [name, { address, family, internal } = assert.fail()] of Object.entries(networkInterfaces())
      .map(([one, all]) => [one, all?.find((each) => each.family === "IPv4")] as const)
      .filter(([, found]) => found !== undefined)) {
      assert.equal(await connected(address, port), internal ? "connected" : "ECONNREFUSED", `${name} ${family}`);
    }
    tell();
    await said("stopping");
    assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED"); // The server goes before the plugins.
    tell();
    const { status, stdout, stderr } = await ended;
    assert.deepEqual([status, stdout], [0, "starting\nhelpdesk is running\nstopping\n"]);
    assert.match(stderr, window(port)); // The link once, and nothing else.
    assert.deepEqual([changes(), seen.open], [hasDatabase ? withdrawn : [], 0]);
  }
});

test("an app whose port is taken does not start: no plugin has begun, and the database is left", async (t) => {
  const app = await appOf(patient);
  const { variables, seen, changes } = await addressFor(t, app);
  const taken = createServer().listen(0, "127.0.0.1");
  await once(taken, "listening");
  t.after(() => taken.close());
  const { port } = taken.address() as AddressInfo;
  assert.deepEqual(await run(t, app, port, { ...development, ...variables }).ended, {
    ...{ status: 1, stdout: "" },
    stderr: `error server.cannot_listen
  The app cannot listen at 127.0.0.1, port ${port}: EADDRINUSE.
  Where: core.port
  Fix: stop the program that has the port, or choose another one in core.port.
`,
  });
  assert.deepEqual([changes(), seen.open, seen.goodbyes], [withdrawn, 0, seen.opened]);
});

test("a plugin that cannot start ends the app, and the port is free again", async (t) => {
  const app = await appOf('start() { throw new Error("enough"); }', withoutCollections);
  const port = await freePort();
  const { status, stdout, stderr } = await run(t, app, port, development).ended;
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /\nerror plugin\.start_failed\n/);
  assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED");
});

test("in production nothing listens, and the window says why and what changes that", async (t) => {
  const app = await appOf(patient, withoutCollections);
  for (const variables of [production, { ...production, APP__CORE__ENVIRONMENT: "production" }]) {
    const port = await freePort();
    const { output, ended, said, tell } = run(t, app, port, variables);
    await said("starting");
    tell();
    await said("helpdesk is running\n");
    assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED");
    tell();
    await said("stopping");
    tell();
    assert.equal((await ended).status, 0);
    assert.equal(output.stderr, notListening);
  }
});

test("RFC 35 rule 10: an app that had many workspaces before does not start as one with a single workspace", async (t) => {
  const app = await appOf(patient);
  const { variables, workspaces, name } = await addressFor(t, app);
  const database = await openDatabase({ ...setup, name });
  const workspace = "019b0000-0000-7000-8000-00000000000a";
  await database
    .transaction(workspace, ({ build, run: send }) =>
      send(build.insertInto("sys_workspace").values({ workspace_id: workspace, state: "active", epoch: 1 })),
    )
    .finally(() => database.close());
  const port = await freePort();
  assert.deepEqual(await run(t, app, port, { ...development, ...variables }).ended, {
    ...{ status: 1, stdout: "" },
    stderr: `error workspace.list_elsewhere
  This database has workspaces, but no list of them: the app was switched to many workspaces before. Set \`workspaces\` back to \`many\`.
  Where: settings["core"]
  Fix: do that, or name the database of another app in "databaseName".
`,
  });
  assert.deepEqual(await workspaces(), []);
});
