import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { test } from "node:test";
import { type Cut, openLine } from "./line.ts";

test("S-055.1 a connection is cut before the database hears that it shall save, and after it has saved", async (t) => {
  const heard: string[] = [];
  const database = createServer((socket) => {
    socket
      .on("error", () => {})
      .on("data", (data) => {
        heard.push(String(data));
        socket.write(`did ${data}`);
      });
  });
  t.after(() => database.close());
  await once(database.listen(0, "127.0.0.1"), "listening");
  const cuts: Cut[] = [];
  const { port } = database.address() as AddressInfo;
  const line = await openLine({ engine: "postgres", host: "127.0.0.1", port }, (cut) => cuts.push(cut));
  t.after(line.close);
  /** What a server hears for each thing that it says, until it is cut off. */
  const asked = async (...texts: readonly string[]) => {
    const socket = connect(line.port, "127.0.0.1");
    const answers: string[] = [];
    for (const text of texts) {
      const answer = Promise.race([
        once(socket, "data").then(([data]) => String(data)),
        once(socket, "close").then(() => "cut"),
      ]);
      socket.write(text);
      answers.push(await answer);
    }
    socket.destroy();
    return answers;
  };
  assert.deepEqual(await asked("INSERT", "COMMIT"), ["did INSERT", "did COMMIT"]);
  line.cutNextSaving();
  assert.deepEqual(await asked("INSERT 2", "COMMIT 2"), ["did INSERT 2", "cut"]);
  line.cutNextSaving();
  assert.deepEqual(await asked("INSERT 3", "COMMIT 3"), ["did INSERT 3", "cut"]);
  assert.deepEqual(heard, ["INSERT", "COMMIT", "INSERT 2", "COMMIT 2", "INSERT 3"]);
  assert.deepEqual(
    cuts.map(({ server, moment }) => [server, moment]),
    [
      ["127.0.0.1", "unanswered"],
      ["127.0.0.1", "unheard"],
    ],
  );
});
