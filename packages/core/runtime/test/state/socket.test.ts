// The socket in `.run`: who gets an answer, and in which folder it is made at all. A process that was killed leaves one behind.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { AppState } from "@unpublished/contracts";
import { askProcesses } from "../../src/state/ask.ts";
import { openStateSocket } from "../../src/state/socket.ts";

const state: AppState = {
  status: "ok",
  release: "1.0.0",
  log: { status: "ok", dropped: 0 },
  numbers: { status: "ok", sending: false },
};
const ask = async () => state;

function appFolder(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), "st-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
const run = (folder: string) => join(folder, ".run");
const sockets = (folder: string) => readdirSync(run(folder)).filter((name) => /^[0-9a-f]{8}\.sock$/u.test(name));
const modeOf = (path: string) => lstatSync(path).mode & 0o777;
/** As a process that was killed leaves it: whoever ends without closing leaves the file, and nobody listens. */
function leaveDead(folder: string, name: string): void {
  const code = `require("net").createServer().listen(${JSON.stringify(join(run(folder), name))}, () => process.exit())`;
  spawnSync(process.execPath, ["--eval", code]);
  assert.ok(lstatSync(join(run(folder), name)).isSocket());
}

test("(S) two processes that start at the same moment both answer, and what a killed one left goes, and nothing else", async (t) => {
  const folder = appFolder(t);
  mkdirSync(run(folder), { mode: 0o755 });
  chmodSync(run(folder), 0o755);
  leaveDead(folder, "00000000.sock");
  leaveDead(folder, "dev-00000000.sock");
  writeFileSync(join(run(folder), "11111111.sock"), "no socket");
  writeFileSync(join(run(folder), "app-key"), "kept");
  assert.deepEqual(await askProcesses(folder), [], "one that was killed is passed over");
  const both = await Promise.all([openStateSocket(folder, ask), openStateSocket(folder, ask)]);
  assert.equal(modeOf(run(folder)), 0o700);
  assert.equal(readFileSync(join(run(folder), ".gitignore"), "utf8"), "*\n");
  const names = sockets(folder).filter((name) => name !== "11111111.sock");
  assert.equal(names.length, 2);
  const asked = await askProcesses(folder);
  assert.deepEqual(
    asked?.map(({ socket, said = "" }) => [socket, JSON.parse(said)]),
    names.map((name) => [name, state]),
  );
  // One more start takes away neither one that answers, nor one that cannot be reached.
  chmodSync(join(run(folder), names[0] ?? ""), 0);
  const third = await openStateSocket(folder, ask);
  assert.deepEqual(
    names.filter((name) => !sockets(folder).includes(name)),
    [],
  );
  await third?.close();
  await Promise.all(both.map((one) => one?.close()));
  assert.deepEqual(readdirSync(run(folder)).toSorted(), [
    ".gitignore",
    "11111111.sock",
    "app-key",
    "dev-00000000.sock",
  ]);
});

test("(S) no folder of somebody else is used or changed: a link counts as one, whatever it leads to", async (t) => {
  const [folder, elsewhere] = [appFolder(t), appFolder(t)];
  chmodSync(elsewhere, 0o755);
  symlinkSync(elsewhere, run(folder));
  assert.equal(await openStateSocket(folder, ask), undefined);
  assert.deepEqual([modeOf(elsewhere), readdirSync(elsewhere)], [0o755, []]);
  assert.equal(await askProcesses(folder), undefined, "nobody can say whether an app runs");
  const file = appFolder(t);
  writeFileSync(run(file), "");
  assert.equal(await openStateSocket(file, ask), undefined);
  const long = join(appFolder(t), "a".repeat(120));
  mkdirSync(long);
  assert.equal(await openStateSocket(long, ask), undefined);
  assert.deepEqual(readdirSync(long), []);
  assert.equal(await askProcesses(long), undefined, "an app can run here without a socket");
  const closed = appFolder(t);
  chmodSync(closed, 0o500);
  assert.equal(await openStateSocket(closed, ask), undefined);
  assert.equal(await askProcesses(closed), undefined, "here too");
  assert.deepEqual(await askProcesses(appFolder(t)), [], "nothing is in the way, so no app runs");
});

test("(S) whoever writes, reads nothing or never goes is in nobody's way, and one that says nothing is silent", async (t) => {
  const folder = appFolder(t);
  const open = await openStateSocket(folder, ask);
  assert.ok(open);
  const path = join(run(folder), sockets(folder)[0] ?? "");
  const idle = Array.from({ length: 20 }, () => connect({ path, allowHalfOpen: true }).on("error", () => {}));
  await Promise.all(idle.map((one) => once(one, "connect")));
  for (const one of idle) {
    one.pause().write("x".repeat(100_000));
  }
  const [answer] = (await askProcesses(folder)) ?? [];
  assert.deepEqual(JSON.parse(answer?.said ?? ""), state);
  const begun = performance.now();
  await open.close();
  assert.ok(performance.now() - begun < 1_000, "a stop waits for nobody");
  assert.deepEqual(sockets(folder), []);

  // Also not for somebody who still waits for the answer.
  const asked = Promise.withResolvers<void>();
  const slow = await openStateSocket(folder, () => {
    asked.resolve();
    return new Promise(() => {});
  });
  const waiting = connect(join(run(folder), sockets(folder)[0] ?? "")).on("error", () => {});
  await asked.promise;
  let isRead = false;
  waiting.write(Buffer.alloc(10_000_000), (error) => {
    isRead = !error;
  });
  await pause(100); // Far more than it takes to read this.
  assert.equal(isRead, false, "nothing that somebody sends is read");
  const from = performance.now();
  await slow?.close();
  assert.ok(performance.now() - from < 1_000);
  waiting.destroy();

  // One that takes the connection and hangs, and one that says more than any app.
  const hanging = createServer(() => {}).listen(join(run(folder), "22222222.sock"));
  const chatty = createServer((socket) => socket.on("error", () => {}).end("x".repeat(400_000))).listen(
    join(run(folder), "33333333.sock"),
  );
  t.after(() => [hanging, chatty].map((server) => server.close()));
  await Promise.all([hanging, chatty].map((server) => once(server, "listening")));
  assert.deepEqual(await askProcesses(folder, 200), [{ socket: "22222222.sock" }, { socket: "33333333.sock" }]);
});
