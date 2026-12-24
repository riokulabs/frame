// The helper with which tests start an app: another program that takes the port meanwhile makes no test fail.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { type TestContext, test } from "node:test";
import { atFreePort, freePort } from "./support/help-desk/client.ts";
import { startHelpDesk } from "./support/help-desk/start.ts";

/** What another program does right after the port was chosen. */
async function take(t: TestContext, port: number, host = "127.0.0.1"): Promise<void> {
  const other = createServer().listen(port, host);
  t.after(() => other.close());
  await once(other, "listening");
}

test("a port that is taken before the app listens is given up for another one", async (t) => {
  const chosen: number[] = [];
  const { port, started } = await atFreePort(async (free) => {
    chosen.push(free);
    if (chosen.length === 1) {
      await take(t, free);
    }
    return startHelpDesk(free);
  });
  t.after(() => started.stop());
  assert.equal(chosen.length, 2);
  assert.equal(port, chosen[1]);
  assert.ok(started.window.includes(`http://localhost:${port}/`));
});

test("if every port is taken, it ends with what the app says", async (t) => {
  const port = await freePort();
  await take(t, port);
  let chosen = 0;
  const choose = async () => {
    chosen += 1;
    return port;
  };
  await assert.rejects(
    atFreePort((free) => startHelpDesk(free), choose),
    (error: Error) => error.message.startsWith(`The app cannot listen at 127.0.0.1, port ${port}: EADDRINUSE.\n`),
  );
  assert.equal(chosen, 5);
});

test("any other error comes at once, also one of listening and one about another port", async () => {
  for (const message of [
    "The app cannot listen at 127.0.0.1, port 80: EACCES.",
    "The app cannot listen at 127.0.0.1, port 1: EADDRINUSE.",
    "The plugin did not start.",
  ]) {
    let started = 0;
    const start = async () => {
      started += 1;
      throw new Error(message);
    };
    await assert.rejects(atFreePort(start), { message });
    assert.equal(started, 1, message);
  }
});
