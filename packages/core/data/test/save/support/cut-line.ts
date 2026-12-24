import assert from "node:assert/strict";
import { connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";

/** Stands between the app and the server, so that a test can cut every connection. */
export async function lineTo(t: TestContext, host: string, port: number) {
  const open = new Set<Socket>();
  const cut = () => {
    for (const socket of open) {
      socket.destroy();
    }
    open.clear();
  };
  const server = createServer((near) => {
    const far = connect(port, host);
    for (const socket of [near, far]) {
      open.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        near.destroy();
        far.destroy();
      });
    }
    near.pipe(far).pipe(near);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    cut();
    server.close();
  });
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  return { cut, port: address.port };
}
