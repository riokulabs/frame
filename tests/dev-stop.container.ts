import "../scripts/check/containers/in-container.ts";
// Nothing of `dev` or of its app stays behind (RFC 55 rules 3, 10 and 21, RFC 54 rule 5). With real signals and a terminal.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Dev, hello, routes } from "./support/dev.ts";

const inTime = { timeout: 50_000 };

test("(S) nothing stays behind, however and whenever it is stopped", inTime, async (t) => {
  const ctrlC = "\u0003";
  const loads = "await setTimeout(20_000);";
  const hangs = "for (;;) {}";
  type Way = (dev: Dev) => unknown;
  const types: Way = (dev) => dev.type(ctrlC);
  const twice: Way = (dev) => dev.type(ctrlC + ctrlC);
  const by =
    (signal: NodeJS.Signals): Way =>
    (dev) =>
      dev.signal(signal);
  for (const [what, atTerminal, next, stop] of [
    ["while it runs", true, undefined, types],
    ["while the next one loads", true, loads, types],
    ["while the next one hangs", true, hangs, types],
    ["twice", true, hangs, twice],
    ["SIGTERM", false, loads, by("SIGTERM")],
    ["the terminal is closed", false, undefined, by("SIGHUP")],
  ] as const) {
    const dev = await Dev.started(t, { atTerminal });
    await dev.runs();
    if (next !== undefined) {
      dev.write(hello, routes("no", next));
      await dev.so("the next one loads", () => dev.living().length === 2);
    }
    stop(dev);
    assert.equal(await dev.ended(), 0, `${what}\n${dev.text}`);
    assert.deepEqual([dev.living(), dev.sockets()], [[], []], what);
    await assert.rejects(dev.get(), what);
  }

  // Killed, it can take nothing away. Its app ends by itself, also one that hangs, and the next `dev` is not kept out.
  const dev = await Dev.started(t);
  await dev.runs();
  dev.write(hello, routes("no", hangs));
  await dev.so("the next one loads", () => dev.living().length === 2);
  dev.signal("SIGKILL");
  await dev.ended();
  await dev.so("nothing is left", () => dev.living().length === 0);
  assert.equal(dev.sockets().length, 1);
  dev.writeRight(hello);
  dev.text = "";
  dev.again();
  await dev.runs();
  // Its own one, and that at which its app gives its state. The one that was left is gone.
  const ofDev = dev.sockets().filter((name) => name.startsWith("dev-"));
  assert.deepEqual([ofDev.length, dev.sockets().length], [1, 2]);
  dev.signal("SIGTERM");
  assert.equal(await dev.ended(), 0);
});
