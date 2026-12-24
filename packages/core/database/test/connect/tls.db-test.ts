import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { rootCertificates } from "node:tls";
import { type DatabaseOptions, type Engine, openPool } from "../../src/connect/connect.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

// The certificate of the server is for localhost and 127.0.0.1, and nobody but itself signed it.
const { ca } = JSON.parse(process.env.TEST_DATABASE ?? "{}") as { ca: string };
const [other = ""] = rootCertificates;
/** RFC 20 rule 40: the code of Node.js tells it from a server that is down. */
const itself = "DEPTH_ZERO_SELF_SIGNED_CERT";
const unavailable = { name: "DatabaseError", code: "database.unavailable" };
const isEncrypted = {
  postgres: "SELECT ssl AS answer FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
  mariadb:
    "SELECT VARIABLE_VALUE <> '' AS answer FROM information_schema.SESSION_STATUS WHERE VARIABLE_NAME = 'SSL_CIPHER'",
};
const sleep = { postgres: "SELECT pg_sleep(4)", mariadb: "SELECT SLEEP(4)" };

/** Stands between app and server at another address. `change` gets each part of what the server says, with its number. */
async function between(
  t: TestContext,
  { host, port }: DatabaseOptions,
  address: string,
  change: (part: Buffer, number: number, client: Socket) => Buffer | undefined = (part) => part,
) {
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const real = connect(Number(port), host);
    let number = 0;
    for (const socket of [client, real]) {
      sockets.add(socket);
      socket.on("error", () => {});
    }
    client.on("data", (part) => real.write(part)).on("close", () => real.destroy());
    real.on("close", () => client.destroy());
    real.on("data", (part) => {
      const changed = change(typeof part === "string" ? Buffer.from(part) : part, number, client);
      number += 1;
      if (changed !== undefined) {
        client.write(changed);
      }
    });
  });
  t.after(() => {
    server.close();
    for (const socket of sockets) {
      socket.destroy();
    }
  });
  server.listen(0, address);
  await once(server, "listening");
  return { host: address, port: (server.address() as AddressInfo).port };
}

/** The first answer of a server that has no certificate. */
const withoutTls = {
  postgres: () => Buffer.from("N"),
  mariadb(greeting: Buffer) {
    // Behind the head, the version, a zero, the ID and 9 bytes stand the abilities. 0x0800 is TLS.
    const at = greeting.indexOf(0, 5) + 1 + 4 + 9;
    const changed = Buffer.from(greeting);
    changed.writeUInt16LE(greeting.readUInt16LE(at) & ~0x0800, at);
    return changed;
  },
};

async function isEncryptedWith(options: DatabaseOptions): Promise<boolean> {
  const pool = await openPool(options);
  const { rows } = await pool.use(({ query }) => query(isEncrypted[options.engine], [])).finally(() => pool.close());
  return Boolean(rows[0]?.answer);
}

/** Refused at once, and not only by the limit of 5 seconds. */
async function refused(options: DatabaseOptions, name: string, code?: string): Promise<void> {
  const start = performance.now();
  // Closed when it opens after all, so that the test fails and does not wait for ever.
  const opened = openPool(options).then((pool) => pool.close());
  const error = await opened.then(
    () => assert.fail(`${name}: it opened`),
    (found) => found,
  );
  const cause = code === undefined ? undefined : { code };
  assert.deepEqual([error.name, error.code, error.cause], [unavailable.name, unavailable.code, cause], name);
  assert.ok(performance.now() - start < 3000, name);
}

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 3: the connection is encrypted, by name and by address`, async (t) => {
    const options = await emptyDatabase(t, engine);
    assert.equal(await isEncryptedWith({ ...options, host: "127.0.0.1", tls: { ca } }), true);
    assert.equal(await isEncryptedWith({ ...options, host: "localhost", tls: { ca } }), true);
    assert.equal(await isEncryptedWith(options), false);
  });

  test(`${engine}: RFC 16 rule 3: a certificate that nobody trusts is refused`, async (t) => {
    const { tls, ...options } = await emptyDatabase(t, engine);
    assert.equal(tls, false);
    await refused(options, "without a certificate of its own", itself);
    await refused({ ...options, tls: { ca: "" } }, "with an empty one", itself);
    await refused({ ...options, tls: { ca: other } }, "with that of somebody else", itself);
    const loose = { ca: other, rejectUnauthorized: false };
    await refused({ ...options, tls: loose }, "with an option that switches the check off", itself);
  });

  test(`${engine}: RFC 16 rule 3: a certificate for another host is refused, although it is trusted`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const elsewhere = await between(t, options, "127.0.0.2");
    // Without TLS the way is open, so it is the certificate that is refused.
    assert.equal(await isEncryptedWith({ ...options, ...elsewhere }), false);
    await refused({ ...options, ...elsewhere, tls: { ca } }, "another address", "ERR_TLS_CERT_ALTNAME_INVALID");
  });

  test(`${engine}: RFC 16 rule 3: a server without encryption is refused, and not used without it`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const plain = await between(t, options, "127.0.0.1", (part, number) =>
      number === 0 ? withoutTls[engine](part) : part,
    );
    await refused({ ...options, ...plain, tls: { ca } }, "no encryption");
  });

  // The driver for MariaDB cannot do this yet: the error of the encryption ends the process (its report 372).
  if (engine === "postgres") {
    test(`${engine}: RFC 16 rule 2: a server that ends in the middle of the encryption is refused at once`, async (t) => {
      const options = await emptyDatabase(t, engine);
      const ending = await between(t, options, "127.0.0.1", (part, number, client) => {
        if (number === 0) {
          return part;
        }
        client.destroy();
        return undefined;
      });
      await refused({ ...options, ...ending, tls: { ca } }, "in the middle");
    });
  }

  test(`${engine}: RFC 16 rule 8: closing breaks off what runs, also with encryption`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const pool = await openPool({ ...options, tls: { ca } });
    const running = assert.rejects(
      pool.use(({ query }) => query(sleep[engine as Engine], [])),
      unavailable,
    );
    const start = performance.now();
    await pool.close(AbortSignal.timeout(200));
    await running;
    assert.ok(performance.now() - start < 2000);
  });
}
