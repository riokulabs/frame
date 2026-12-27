// Stands between the test kit and the server, so that a test sees which databases the kit makes, and can take one away.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { type AddressInfo, createServer, Socket } from "node:net";
import { inspect } from "node:util";
import { DatabaseError, type DatabaseOptions, isEmptyDatabase } from "@unpublished/database";

interface Server extends Readonly<Record<"host" | "user" | "password" | "database", string>> {
  readonly engine: "postgres" | "mariadb";
  readonly port: number;
}
const { TEST_DATABASE: one, APP_TEST_SETUPS_FILE: list } = process.env;
/** A test that runs once gets a list of both servers, and takes the first one. */
const [server = assert.fail("Run this test with: node --run test:db")]: readonly Server[] =
  one !== undefined ? [JSON.parse(one)] : list !== undefined ? JSON.parse(readFileSync(list, "utf8")) : [];

/** With `cut`, a new database can be entered once, to mark it, and then no more, as when the server goes away. */
export const line = { made: new Set<string>(), cut: false };
/** Whether a test asks now, and not the kit. */
let isTest = false;
const entered = new Map<string, number>();

/** From before the kit closes the network. It leaves only the relay open, and that has to reach the server. */
const { connect }: { connect: (this: Socket, port: number, host: string) => Socket } = Socket.prototype;

const relay = createServer((client) => {
  const real = connect.call(new Socket(), server.port, server.host);
  // Otherwise each small statement would wait for the next one.
  client.setNoDelay();
  real.setNoDelay();
  const isAsked = isTest;
  client.on("data", (data) => {
    const sent = data.toString("latin1");
    const [found] = /check_[0-9a-f]{16}/.exec(sent) ?? [];
    if (found === undefined || isAsked) {
      return;
    }
    if (/ (DATABASE|WHERE) /i.test(sent)) {
      line.made.add(found); // A statement that names it, from a connection to another one.
      return;
    }
    const times = (entered.get(found) ?? 0) + 1;
    entered.set(found, times);
    if (line.cut && times > 1) {
      client.destroy();
    }
  });
  client.on("error", () => {}).on("close", () => real.destroy());
  real.on("error", () => {}).on("close", () => client.destroy());
  client.pipe(real).pipe(client);
});
await once(relay.listen(0, "127.0.0.1"), "listening");
relay.unref();

const { engine, user, password, database } = server;
/** As it stands in the file with the setups. Without TLS, or the relay could not read the names. */
export const setup = {
  ...{ engine, host: "127.0.0.1", port: (relay.address() as AddressInfo).port },
  ...{ user, password, database },
};

/** Those that the kit made and that are still there. */
export async function databasesOfTheKit(): Promise<readonly string[]> {
  const options: DatabaseOptions = {
    ...{ engine, host: setup.host, port: setup.port, user, name: database },
    ...{ password: { reveal: () => password }, tls: false },
  };
  isTest = true;
  try {
    // It answers, so a database that it does not open is gone.
    await isEmptyDatabase(options);
    return await thereIn(options);
  } finally {
    isTest = false;
  }
}

async function thereIn(options: DatabaseOptions): Promise<readonly string[]> {
  const isThere = async (made: string) => {
    try {
      await isEmptyDatabase({ ...options, name: made });
      return true;
    } catch (error) {
      assert.ok(error instanceof DatabaseError && error.code === "database.unavailable", inspect(error));
      return false;
    }
  };
  const names = [...line.made];
  const there = await Promise.all(names.map(isThere));
  return names.filter((_, index) => there[index]);
}
