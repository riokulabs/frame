import "../scripts/check/containers/in-container.ts";
// An error that nobody catches while the plugins of the new app start (RFC 55 rule 57).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Dev, hello, routes } from "./support/dev.ts";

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
      "node_modules/own-port/plugin.manifest.json": '{ "format": 1, "key": "own-port", "module": "./index.js" }',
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
