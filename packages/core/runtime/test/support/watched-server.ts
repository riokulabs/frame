// The database server that `node --run test:db` starts, and what an app does with it.
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import type { DatabaseOptions } from "@unpublished/database";

interface Server {
  readonly engine: DatabaseOptions["engine"];
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
}
const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
export const server: Server = JSON.parse(given);
export const { engine } = server;
/** The database that each server has from the beginning. */
export const first = { postgres: "postgres", mariadb: "mysql" }[engine];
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

const { host, port: serverPort, user, password } = server;
export const setup = {
  engine,
  host,
  port: serverPort,
  user,
  password: { reveal: () => password },
  tls: false,
} as const;

/** Between the app and the server. It sees each connection, whether the client said goodbye, and what it sent. */
export async function watched(t: TestContext, target?: Server) {
  const seen = { opened: 0, open: 0, goodbyes: 0 };
  const sent: Buffer[] = [];
  const sockets = new Set<Socket>();
  let isAway = false;
  let cut: string | undefined;
  const between = createServer({ noDelay: true }, (client) => {
    if (isAway) {
      client.on("error", () => {}).destroy();
      return;
    }
    seen.opened += 1;
    seen.open += 1;
    sockets.add(client);
    const own: Buffer[] = [];
    client.on("data", (data: Buffer) => {
      own.push(data);
      sent.push(data);
      if (cut !== undefined && data.includes(cut)) {
        cut = undefined;
        client.destroy();
      }
    });
    client
      .on("error", () => {})
      .on("close", () => {
        seen.open -= 1;
        seen.goodbyes += saidGoodbye(Buffer.concat(own)) ? 1 : 0;
      });
    if (target !== undefined) {
      const real = connect({ port: target.port, host: target.host, noDelay: true });
      sockets.add(real);
      real.on("error", () => {}).on("close", () => client.destroy());
      client.on("close", () => real.destroy());
      client.pipe(real).pipe(client);
    }
  });
  between.listen(0, "127.0.0.1");
  await once(between, "listening");
  const cutAll = () => {
    for (const socket of sockets) {
      socket.destroy();
    }
  };
  t.after(() => {
    between.close();
    cutAll();
  });
  /** Cuts every connection, and each new one, until the server is back. */
  const away = (value: boolean) => {
    isAway = value;
    if (value) {
      cutAll();
    }
  };
  // No boundary in front: the length of a message stands there, and can look like a letter.
  const changes = () =>
    Buffer.concat(sent)
      .toString("latin1")
      .match(/(?:CREATE|ALTER|DROP) \w+|(?:INSERT INTO|DELETE FROM|UPDATE) \w+(?= SET| WHERE| \()/gi) ?? [];
  /** Cuts the first connection that sends this, once. */
  const cutAt = (text: string) => {
    cut = text;
  };
  return { seen, changes, away, cutAt, port: (between.address() as AddressInfo).port };
}
