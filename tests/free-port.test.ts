// The helper with which tests start an app: another program that takes the port meanwhile makes no test fail.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { freePort } from "./shared/free-port.ts";
import { atFreePort } from "./support/help-desk/client.ts";
import { startHelpDesk } from "./support/help-desk/start.ts";

/** What another program does right after the port was chosen. */
async function take(t: TestContext, port: number, host = "127.0.0.1"): Promise<void> {
  const other = createServer().listen(port, host);
  t.after(() => other.close());
  await once(other, "listening");
}

test("a port that a test has chosen goes to no other one until that test ends, also if it is killed", async () => {
  const helper = JSON.stringify(new URL("shared/free-port.ts", import.meta.url).href);
  const other = spawn(process.execPath, [
    ...["--input-type=module", "--eval"],
    `import { freePort } from ${helper}; console.log(await freePort()); setInterval(() => {}, 1_000);`,
  ]);
  const port = Number(String((await once(other.stdout, "data"))[0]));
  const from = (choices: number[]) => freePort(async () => choices.shift() ?? assert.fail());
  const [free, later] = [await freePort(), await freePort()];
  assert.notEqual(await from([port, free, later, 19_999]), port);
  other.kill("SIGKILL");
  await once(other, "exit");
  // The first one finds what was left behind, and the next one gets the port.
  assert.equal(await from([port, port]), port);
});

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

test("an attempt that failed has ended before the next one, and leaves no open port and no folder", async (t) => {
  const folders = async () => (await readdir(tmpdir())).filter((name) => name.startsWith("help-desk-"));
  // A place of its own, because other tests make such folders at the same time.
  const before = process.env["TMPDIR"];
  const own = await mkdtemp(join(tmpdir(), "free-port-"));
  process.env["TMPDIR"] = own;
  t.after(async () => {
    if (before === undefined) {
      delete process.env["TMPDIR"];
    } else {
      process.env["TMPDIR"] = before;
    }
    await rm(own, { recursive: true });
  });
  let first: number | undefined;
  const { started } = await atFreePort(async (free) => {
    if (first === undefined) {
      first = free;
      await take(t, free, "::1"); // The app has 127.0.0.1 by then, and has to give it back.
    } else {
      assert.deepEqual(await folders(), []);
      await take(t, first);
    }
    return startHelpDesk(free);
  });
  assert.equal((await folders()).length, 1);
  await started.stop();
  assert.deepEqual(await folders(), []);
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
