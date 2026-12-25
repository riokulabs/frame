// Each app uses one of the two drivers, so the other one is never loaded, and none before the first connection.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { type AddressInfo, createServer, Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { promisify } from "node:util";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";
import { openMariadb } from "../../src/connect/mariadb.ts";
import { openPostgres } from "../../src/connect/postgres.ts";

const run = promisify(execFile);
const optionsFor = (engine: Engine, port: number): DatabaseOptions => ({
  engine,
  host: "127.0.0.1",
  port,
  name: "a",
  user: "a",
  tls: false,
});

/** Counts who connects, and ends each connection at once. */
async function countingServer(t: TestContext) {
  let connections = 0;
  const server = createServer((socket) => {
    connections += 1;
    socket.on("error", () => {}).destroy();
  });
  t.after(() => server.close());
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return { port: (server.address() as AddressInfo).port, connections: () => connections };
}

test("a process loads the driver of its database with the first connection, and never the other one", async (t) => {
  const { port } = await countingServer(t);
  const loadedFor = async (engine: Engine) => {
    const code = `
      import { registerHooks } from "node:module";
      const loaded = new Set();
      registerHooks({
        load(url, context, next) {
          const [, name] = /node_modules\\/(pg|mariadb)\\//.exec(url) ?? [];
          if (name !== undefined) loaded.add(name);
          return next(url, context);
        },
      });
      const { openDatabase } = await import("@unpublished/database");
      const before = [...loaded];
      await openDatabase(${JSON.stringify(optionsFor(engine, port))}).catch(() => {});
      console.log(JSON.stringify([before, [...loaded]]));`;
    const { stdout } = await run(process.execPath, ["--input-type=module", "--eval", code], {
      cwd: import.meta.dirname,
    });
    return JSON.parse(stdout);
  };
  assert.deepEqual(await Promise.all([loadedFor("postgres"), loadedFor("mariadb")]), [
    [[], ["pg"]],
    [[], ["mariadb"]],
  ]);
});

test("a driver that is not installed is named at once, and is no server that is away", async () => {
  const errorFor = async (engine: Engine) => {
    const code = `
      import { registerHooks } from "node:module";
      registerHooks({
        resolve: (name, context, next) => next(["pg", "mariadb"].includes(name) ? "not-installed" : name, context),
      });
      const { openDatabase } = await import("@unpublished/database");
      await openDatabase(${JSON.stringify(optionsFor(engine, 1))}).catch(({ code, message }) => {
        console.log(JSON.stringify([code, message]));
      });`;
    const { stdout } = await run(process.execPath, ["--input-type=module", "--eval", code], {
      cwd: import.meta.dirname,
    });
    return JSON.parse(stdout);
  };
  assert.deepEqual(await Promise.all([errorFor("postgres"), errorFor("mariadb")]), [
    [null, 'The driver of the database is not installed. Run "npm install pg".'],
    [null, 'The driver of the database is not installed. Run "npm install mariadb".'],
  ]);
});

test("whoever gives up while the driver is loaded gets no connection afterwards", async (t) => {
  const { port, connections } = await countingServer(t);
  for (const [engine, open] of [["postgres", openPostgres] as const, ["mariadb", openMariadb] as const]) {
    const socket = new Socket();
    const opening = open(optionsFor(engine, port), socket);
    socket.destroy();
    await assert.rejects(opening, /The connection was given up\./, engine);
  }
  assert.equal(connections(), 0);
});
