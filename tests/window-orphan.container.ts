import "../scripts/check/containers/in-container.ts";
// `start`, whose window is killed while the code of the app hangs. Then the app hears of nothing any more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Dev, hello, routes } from "./support/dev.ts";

/** Nothing else runs in this process meanwhile. */
const hanging = `export const hang = route("GET /hang/:ms", {
  from: "anyone", limit: "1000 per minute",
  handle: ({ params }) => { const end = Date.now() + Number(params.ms); while (Date.now() < end) {} return "back"; },
});`;

test("(S) an app that hangs ends when its window is killed, and one that still answers finishes first", {
  timeout: 55_000,
}, async (t) => {
  const more = { [hello]: routes("one", hanging) };
  const start = await Dev.started(t, { command: "start", more });
  await start.runs();
  const [app = 0] = start.living();
  // It hangs for longer than the thread waits, but its window is there.
  assert.equal(await start.get("/hang/6000"), "back");
  assert.equal(await start.get(), "one");

  const answer = start.get("/slow/5000");
  await pause(500);
  start.signal("SIGKILL");
  assert.equal(await answer, "one", "it was asked before");
  await start.so("the app has stopped by itself", () => !start.living().includes(app));

  start.text = "";
  start.again();
  await start.runs();
  const lost = start.get("/hang/600000").catch(() => "lost");
  await pause(500);
  assert.equal(start.living().length, 1);
  start.signal("SIGKILL");
  await start.so("nothing is left", () => start.living().length === 0);
  assert.equal(await lost, "lost");
  start.text = "";
  start.again();
  await start.runs(); // The port is free.
  start.signal("SIGTERM");
  await start.ended();
});
