import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { test } from "node:test";
import { proxyTo } from "./proxy.ts";

test("a statement that is on its way is still cut when the plan is taken back before its answer", {
  timeout: 5_000,
}, async (t) => {
  const arrived = Promise.withResolvers<Socket>();
  const server = createServer((socket) => socket.once("data", () => arrived.resolve(socket)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const none = { name: "none", user: "nobody", password: { reveal: () => "" } };
  const proxy = await proxyTo(t, { engine: "postgres", host: "127.0.0.1", port, ...none });

  proxy.plan({ at: /BEGIN/, does: "cut" });
  const client = connect(proxy.options.port ?? 0, "127.0.0.1");
  const closed = once(client, "close");
  client
    .on("error", () => {})
    .resume()
    .write("BEGIN");
  const atServer = await arrived.promise;
  proxy.plan(undefined);
  atServer.on("error", () => {}).write("done");
  await closed;
  assert.equal(proxy.kept(), 0);
});
