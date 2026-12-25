// The helper with which tests let an app listen: another program that takes the port meanwhile makes no test fail.
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { type TestContext, test } from "node:test";
import { type AppError, createApp } from "@unpublished/runtime";
import { freePort } from "../../../../../tests/shared/free-port.ts";
import { listeningIn, pluginApp } from "../support/opened-app.ts";

/** A port that another program has. */
async function takenPort(t: TestContext): Promise<number> {
  const other = createServer().listen(0, "127.0.0.1");
  t.after(() => other.close());
  await once(other, "listening");
  return (other.address() as AddressInfo).port;
}
async function listeningApp(folder: string) {
  const app = await createApp({ folder });
  try {
    await app.listen();
  } catch (error) {
    await app.close();
    throw error;
  }
  return app;
}

test("a port that is taken before the app listens is given up for another one", async (t) => {
  const { folder } = await pluginApp({ plugins: {} });
  const ports = [await takenPort(t), await freePort()];
  const free = ports[1];
  const choose = async () => ports.shift() ?? assert.fail("It chose a third time.");
  const { port, started: app } = await listeningIn(folder, () => listeningApp(folder), choose);
  t.after(() => app.close());
  assert.equal(port, free);
  assert.equal((await fetch(`http://localhost:${port}/.ready`)).status, 200);
});

test("if every port is taken, the fifth attempt gives the error of the app", async (t) => {
  const { folder } = await pluginApp({ plugins: {} });
  const port = await takenPort(t);
  let chosen = 0;
  const choose = async () => {
    chosen += 1;
    return port;
  };
  await assert.rejects(
    listeningIn(folder, () => listeningApp(folder), choose),
    ({ code }: AppError) => code === "server.cannot_listen",
  );
  assert.equal(chosen, 5);
});

test("any other error comes at once", async () => {
  const { folder } = await pluginApp({ plugins: {} });
  const error = new Error("The plugin did not start.");
  let started = 0;
  const start = async () => {
    started += 1;
    throw error;
  };
  await assert.rejects(listeningIn(folder, start), error);
  assert.equal(started, 1);
});
