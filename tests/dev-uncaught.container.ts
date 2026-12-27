import "../scripts/check/containers/in-container.ts";
// An error that nobody catches while the plugins of the new app start (RFC 55 rule 57).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { appToWorkOn, Dev, hello, main, routes } from "./support/dev.ts";

/** It has a port of its own and does not wait for it, so nobody catches the error of one that is taken. */
const plugin = `import { createServer } from "node:http";
import { setTimeout } from "node:timers/promises";
let server;
export default { key: "own-port",
  async start() { globalThis.whileStarting?.(); await setTimeout(500);
    server = createServer((_, answer) => answer.end("mine")); server.listen(3001, "127.0.0.1"); },
  stop() { server.close(); server.closeAllConnections(); } };`;
const mistake =
  'globalThis.whileStarting = () => globalThis.setTimeout(() => { throw new Error("nobody waits for this"); }, 20);';
const ofPlugin = async () => (await fetch("http://127.0.0.1:3001", { signal: AbortSignal.timeout(5_000) })).text();

test("RFC 55 rule 57: a mistake that nobody caught leaves the old app alone, and a port that is taken does not", {
  timeout: 55_000,
}, async (t) => {
  const dev = await Dev.started(t, {
    more: {
      "app.config.json": '{ "app": "helpdesk", "plugins": ["own-port"] }',
      "node_modules/own-port/package.json": '{ "type": "module" }',
      "node_modules/own-port/plugin.manifest.json":
        '{ "format": 1, "framework": "~0.0.0", "key": "own-port", "module": "./index.js" }',
      "node_modules/own-port/index.js": plugin,
    },
  });
  await dev.runs();
  const [old] = dev.living();
  const failed = await dev.saves(hello, routes("wrong", mistake), /The app answers as before\./u);
  assert.equal(failed.match(/app\.uncaught_error/gu)?.length, 1, failed);
  assert.match(failed, /nobody waits for this[\s\S]*routes\/hello\.ts/u);
  assert.deepEqual([await dev.get(), await ofPlugin(), dev.living()[0]], ["one", "mine", old]);

  const said = await dev.saves(hello, routes("two"));
  assert.doesNotMatch(said, /error /u);
  assert.deepEqual([await dev.get(), await ofPlugin()], ["two", "mine"]);
});

/** The error comes when the test says so. */
const late = `import { existsSync } from "node:fs";
export default { key: "own-port", start() {
  const looks = setInterval(() => { if (existsSync("now")) { clearInterval(looks);
    throw Object.assign(new Error("taken, but late"), { code: "EADDRINUSE" }); } }, 10); } };`;

test("RFC 55 rule 57: once the new app has said that it is ready, it says itself why it ends", {
  timeout: 20_000,
}, async (t) => {
  const folder = await appToWorkOn({
    "app.config.json": '{ "app": "helpdesk", "plugins": ["own-port"] }',
    "node_modules/own-port/package.json": '{ "type": "module" }',
    "node_modules/own-port/plugin.manifest.json":
      '{ "format": 1, "framework": "~0.0.0", "key": "own-port", "module": "./index.js" }',
    "node_modules/own-port/index.js": late,
  });
  const child = spawn(process.execPath, [join(dirname(main), "dev/dev-in-child.js"), folder], {
    ...{ cwd: folder, env: { PATH: process.env["PATH"] }, stdio: ["ignore", "pipe", "pipe", "pipe"] },
  });
  t.after(() => child.kill("SIGKILL"));
  const pipe = child.stdio[3] as import("node:net").Socket;
  let [shown, told] = ["", ""];
  for (const output of [child.stdout, child.stderr]) {
    output?.setEncoding("utf8").on("data", (text: string) => {
      shown += text;
    });
  }
  pipe.setEncoding("utf8").on("data", (text: string) => {
    told += text;
    if (told.includes("dev.ready")) {
      writeFileSync(join(folder, "now"), ""); // It has not heard yet that it may listen.
    }
  });
  const link = { link: "s".repeat(43), cookie: "t".repeat(43) };
  pipe.write(`${JSON.stringify({ link, isBesideAnother: true })}\n`);
  const [code] = await once(child, "close");
  assert.equal(code, 1, shown);
  assert.match(told, /app\.uncaught_error.*own-port\/index\.js/u); // The window puts it into words.
  assert.doesNotMatch(told, /dev\.needs_place/u);
});
