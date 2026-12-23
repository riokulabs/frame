import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, createServer, Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { inspect } from "node:util";
import { type DatabaseOptions, type Engine, openDatabase, openPool } from "../../src/connect/connect.ts";
import { settingsOf } from "../../src/connect/mariadb.ts";
import { connectionsTo, emptyDatabase, engines } from "../support/empty-database.ts";

// PostgreSQL does not notice that its client is gone while it sleeps, and dropping the database waits 5 seconds at most.
const sleep = { postgres: "SELECT pg_sleep(3)", mariadb: "SELECT SLEEP(3)" };
const times = {
  postgres: "SELECT DATE '2026-03-29' AS day, TIME '01:30' AS hour, TIMESTAMP '2026-03-29 01:30' AS moment",
  mariadb: "SELECT DATE '2026-03-29' AS day, TIME '01:30' AS hour, CAST('2026-03-29 01:30' AS DATETIME(3)) AS moment",
};
const unavailable = { name: "DatabaseError", code: "database.unavailable" };

/** A server that takes every connection and never says a word. */
async function silentServer(t: TestContext) {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    // A connection that is broken off is what some tests want.
    socket.on("error", () => {}).on("close", () => sockets.delete(socket));
    // Without reading, it would not notice the end.
    socket.resume();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const options = (engine: Engine): DatabaseOptions => ({
    ...{ engine, host: "127.0.0.1", port, name: "helpdesk", user: "app", tls: false },
  });
  return { options, sockets };
}

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 1: opens a database, and closes it without leaving a connection`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const db = await openDatabase(options);
    assert.notEqual(await connectionsTo(options), 0);
    assert.equal(db.engine, engine);
    await db.close();
    // A second time does nothing.
    await db.close();
    await pause(100);
    assert.equal(await connectionsTo(options), 0);
  });

  test(`${engine}: RFC 16 rule 1: gives up after 5 seconds on a server that never answers`, async (t) => {
    const { options, sockets } = await silentServer(t);
    const start = performance.now();
    await assert.rejects(openDatabase(options(engine)), unavailable);
    const ms = performance.now() - start;
    assert.ok(ms > 4900 && ms < 6000, `${ms} ms`);
    await pause(100);
    assert.equal(sockets.size, 0, "the connection is given up too");
  });

  test(`${engine}: RFC 16 rule 1: fails at once when nothing listens there`, async (t) => {
    const { options } = await silentServer(t);
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, "close");
    const start = performance.now();
    await assert.rejects(openDatabase({ ...options(engine), port }), unavailable);
    assert.ok(performance.now() - start < 1000);
  });

  test(`${engine}: RFC 16 rule 1: throws the reason of its signal, before and while it connects`, async (t) => {
    const { options, sockets } = await silentServer(t);
    const reason = new Error("the app stops");
    const isReason = (error: unknown) => error === reason;
    await assert.rejects(openDatabase({ ...options(engine), signal: AbortSignal.abort(reason) }), isReason);
    assert.equal(sockets.size, 0, "it did not even connect");

    const stop = new AbortController();
    const start = performance.now();
    const opening = openDatabase({ ...options(engine), signal: stop.signal });
    setTimeout(() => stop.abort(reason), 100);
    await assert.rejects(opening, isReason);
    assert.ok(performance.now() - start < 1000);
    await pause(100);
    assert.equal(sockets.size, 0, "the connection is given up too");
  });

  test(`${engine}: RFC 16 rule 43: an error shows no address, account, database or password`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const hidden = { user: "somebody_else", password: "Wrong-Word-4711", name: options.name, host: "localhost" };
    const error = await openDatabase({ ...options, ...hidden, password: { reveal: () => hidden.password } }).then(
      () => assert.fail("it opened"),
      (thrown: unknown) => thrown,
    );
    assert.ok(error instanceof Error);
    assert.deepEqual({ name: error.name, code: "code" in error && error.code }, unavailable);
    const printed = `${error}\n${error.stack}\n${JSON.stringify(error)}\n${inspect(error, { depth: Infinity, showHidden: true })}`;
    for (const [what, text] of Object.entries(hidden)) {
      assert.ok(!printed.includes(text), `the ${what} is in:\n${printed}`);
    }
  });

  test(`${engine}: RFC 16 rule 42: a time comes back as it is stored, in every time zone of the computer`, async (t) => {
    const { TZ } = process.env;
    t.after(() => {
      if (TZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = TZ;
      }
    });
    const pool = await openPool(await emptyDatabase(t, engine));
    // 01:30 on this day does not exist in London.
    for (const zone of ["Europe/London", "America/Los_Angeles"]) {
      process.env.TZ = zone;
      const { rows } = await pool.use((connection) => connection.query(times[engine], []));
      const moment = { postgres: "2026-03-29 01:30:00", mariadb: "2026-03-29 01:30:00.000" }[engine];
      assert.deepEqual({ ...rows[0] }, { day: "2026-03-29", hour: "01:30:00", moment }, zone);
    }
    await pool.close();
  });

  test(`${engine}: RFC 16 rule 4: never uses more connections than max, or 10`, async (t) => {
    const options = await emptyDatabase(t, engine);
    for (const [max, expected] of [[2, 2] as const, [undefined, 10] as const]) {
      const pool = await openPool(max === undefined ? options : { ...options, max });
      let now = 0;
      let most = 0;
      const calls = Array.from({ length: expected + 3 }, () =>
        pool.use(async (connection) => {
          now += 1;
          most = Math.max(most, now);
          await connection.query("SELECT 1", []);
          await pause(50);
          now -= 1;
        }),
      );
      await Promise.all(calls);
      assert.equal(most, expected);
      await pool.close();
    }
  });

  test(`${engine}: RFC 16 rules 7 and 8: closing waits for the calls that run, and takes no new one`, async (t) => {
    const pool = await openPool(await emptyDatabase(t, engine));
    const order: string[] = [];
    const running = pool.use(async (connection) => {
      await pause(200);
      await connection.query("SELECT 1", []);
      order.push("call");
    });
    await pause(50);
    const closing = pool.close().then(() => order.push("closed"));
    await assert.rejects(
      pool.use(async () => order.push("new call")),
      unavailable,
    );
    await Promise.all([running, closing]);
    assert.deepEqual(order, ["call", "closed"]);
    await assert.rejects(
      pool.use(async () => order.push("later call")),
      unavailable,
    );
    assert.equal(order.length, 2);
  });

  test(`${engine}: RFC 16 rule 8: closing breaks off what runs when its signal is aborted`, async (t) => {
    const pool = await openPool(await emptyDatabase(t, engine));
    const running = assert.rejects(
      pool.use((connection) => connection.query(sleep[engine], [])),
      unavailable,
    );
    await pause(100);
    const start = performance.now();
    await pool.close(AbortSignal.timeout(100));
    await running;
    assert.ok(performance.now() - start < 1500);
  });
}

// MariaDB has the encoding at each table and connection, so there is nothing to refuse.
if (engines.includes("postgres")) {
  test("RFC 16 rule 2: refuses a PostgreSQL database in another encoding, and lets go of it", async (t) => {
    const settings = "ENCODING 'SQL_ASCII' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0";
    const options = await emptyDatabase(t, "postgres", settings);
    await assert.rejects(openDatabase(options), { name: "DatabaseError", code: "database.unsupported_server" });
    await pause(100);
    assert.equal(await connectionsTo(options), 0);
  });
}

if (engines.includes("mariadb")) {
  test("the MariaDB driver sends one statement after another, and lets no server send us elsewhere", () => {
    const options = { engine: "mariadb", host: "127.0.0.1", name: "helpdesk", user: "app" } as const;
    const { pipelining, permitRedirect } = settingsOf(options, new Socket());
    assert.deepEqual({ pipelining, permitRedirect }, { pipelining: false, permitRedirect: false });
  });

  test("the MariaDB driver gets a socket that sends at once", (t) => {
    const socket = new Socket();
    t.mock.method(socket, "connect", () => socket);
    const noDelay = t.mock.method(socket, "setNoDelay");
    settingsOf({ engine: "mariadb", host: "127.0.0.1", name: "helpdesk", user: "app" }, socket).stream(() => {});
    assert.deepEqual(noDelay.mock.calls[0]?.arguments, [true]);
  });
}
