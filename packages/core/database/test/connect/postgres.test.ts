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

/** The messages that a client sent after its first one, which has no letter. */
function messagesIn(sent: Buffer): { readonly letter: string; readonly content: Buffer }[] {
  const messages = [];
  for (let at = sent.readInt32BE(0); at < sent.length; at += 1 + sent.readInt32BE(at + 1)) {
    const end = at + 1 + sent.readInt32BE(at + 1);
    messages.push({ letter: sent.toString("latin1", at, at + 1), content: sent.subarray(at + 5, end) });
  }
  return messages;
}

test("no statement gets a name, so the server plans each run for its own values", async (t) => {
  // With a name, the server chooses one plan for all after a few runs: that of a small company, also for a huge one.
  let sent = Buffer.alloc(0);
  let answered = 0;
  const done = ["1", "2", "n"].map((letter) => message(letter, Buffer.alloc(0)));
  const answer = Buffer.concat([...done, message("C", Buffer.from("SELECT 0\0")), message("Z", Buffer.from("I"))]);
  const server = createServer((line) => {
    line.on("error", () => {});
    line.once("data", () => line.write(welcome));
    line.on("data", (part: Buffer) => {
      sent = Buffer.concat([sent, part]);
      const synced = messagesIn(sent).filter(({ letter }) => letter === "S").length;
      for (; answered < synced; answered += 1) {
        line.write(answer);
      }
    });
  });
  t.after(() => server.close());
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const socket = new Socket();
  t.after(() => socket.destroy());
  const { query } = await openPostgres(
    { engine: "postgres", host: "127.0.0.1", port, name: "a", user: "a", tls: false, password: { reveal: () => "a" } },
    socket,
  );
  for (const value of ["1", "2", "3"]) {
    await query("SELECT id FROM ticket WHERE id = $1", [value]);
  }
  const names = messagesIn(sent).flatMap(({ letter, content }) =>
    letter === "P" ? [content.toString("utf8", 0, content.indexOf(0))] : [],
  );
  assert.deepEqual(names, ["", "", ""]);
});
