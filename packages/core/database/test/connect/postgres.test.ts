import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, createServer, Socket } from "node:net";
import { test } from "node:test";
import { openPostgres } from "../../src/connect/postgres.ts";

/** One message of PostgreSQL: a letter, the length and the content. */
const message = (letter: string, content: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeInt32BE(content.length + 4);
  return Buffer.concat([Buffer.from(letter), length, content]);
};
const welcome = Buffer.concat([message("R", Buffer.alloc(4)), message("Z", Buffer.from("I"))]);
const ended = message("E", Buffer.from("SFATAL\0VFATAL\0C57P01\0Mended by an administrator\0\0"));

test("RFC 16 rules 20 and 49: a server that ends an idle connection breaks it before it closes the line", async (t) => {
  const server = createServer((line) => {
    line.on("error", () => {});
    // It says that it ends, and has not closed the line yet.
    line.once("data", () => line.write(welcome, () => setTimeout(() => line.write(ended), 20)));
  });
  t.after(() => server.close());
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const socket = new Socket();
  t.after(() => socket.destroy());
  await openPostgres(
    { engine: "postgres", host: "127.0.0.1", port, name: "a", user: "a", tls: false, password: { reveal: () => "a" } },
    socket,
  );
  assert.equal(socket.destroyed, false);
  await once(socket, "close", { signal: AbortSignal.timeout(2000) });
});
