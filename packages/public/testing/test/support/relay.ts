// Stands between the test kit and the server, so that a test sees which databases the kit makes, and can take one away.
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { inspect } from "node:util";
import { DatabaseError, type DatabaseOptions, isEmptyDatabase } from "@unpublished/database";

const text = process.env.TEST_DATABASE ?? assert.fail("Run this test with: node --run test:db");
const server: { engine: "postgres" | "mariadb"; host: string; port: number; user: string } & Record<
  "password" | "database",
  string
> = JSON.parse(text);

/** With `cut`, a new database can be entered once, to mark it, and then no more, as when the server goes away. */
export const line = { made: new Set<string>(), cut: false };
const entered = new Map<string, number>();

const relay = createServer((client) => {
  const real = connect(server.port, server.host);
  client.on("data", (data) => {
    const sent = data.toString("latin1");
    const [found] = /check_[0-9a-f]{16}/.exec(sent) ?? [];
    if (found === undefined) {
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

/** Those that the kit made and that are still there. Asks the server itself, past the relay. */
export async function databasesOfTheKit(): Promise<readonly string[]> {
  const { host, port } = server;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, name: database },
    ...{ password: { reveal: () => password }, tls: false },
  };
  // It answers, so a database that it does not open is gone.
  await isEmptyDatabase(options);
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
