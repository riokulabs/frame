import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { isThere } from "./support/dev.ts";
import { ask, processesIn, so, started } from "./support/processes.ts";

test("nobody waits for a process that died while it got their connection", { timeout: 55_000 }, async (t) => {
  const { app, child, ended } = await started(t, 2);
  let waiting = 0;
  /** Each request has a connection of its own, because only a new one is handed over. */
  const askUntil = async (isOver: () => boolean) => {
    while (!isOver()) {
      waiting += 1;
      await ask("/hello");
      waiting -= 1;
    }
  };
  for (let death = 1; death <= 6; death += 1) {
    let isOver = false;
    const callers = Array.from({ length: 32 }, () => askUntil(() => isOver));
    await pause(300);
    const [oldest] = processesIn(app.text).filter(isThere);
    process.kill(oldest ?? assert.fail("nobody runs"), "SIGKILL");
    await pause(100);
    isOver = true;
    await so({ text: "" }, "everybody has an answer or an error", () => waiting === 0, 5);
    await Promise.all(callers);
    const running = () => app.text.match(/"event":"app\.running"/gu)?.length;
    await so(app, "there are two again", () => running() === 2 + death);
  }
  child.kill("SIGTERM");
  assert.deepEqual(await ended, [0, null]);
});
