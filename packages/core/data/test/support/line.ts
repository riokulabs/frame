import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import { type Database, openDatabase } from "@unpublished/database";

/** The same database over a line that a test can cut. */
export async function breakable(t: TestContext, options: Parameters<typeof openDatabase>[0]) {
  const sockets = new Set<Socket>();
  const server = createServer((near) => {
    const far = connect({ host: options.host, port: options.port ?? assert.fail() });
    for (const [from, to] of [
      [near, far],
      [far, near],
    ] as const) {
      sockets.add(from);
      from.on("error", () => to.destroy()).pipe(to);
    }
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const cut = () => {
    server.close();
    for (const socket of sockets) {
      socket.destroy();
    }
  };
  t.after(cut);
  const { port } = server.address() as AddressInfo;
  const database: Database = await openDatabase({ ...options, host: "127.0.0.1", port });
  t.after(() => database.close(AbortSignal.timeout(500)));
  return { database, cut };
}
