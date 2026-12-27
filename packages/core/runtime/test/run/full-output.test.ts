// Apps whose standard error is a full pipe that nobody reads.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import { pluginApp } from "../support/opened-app.ts";

const fill = 'process.stderr.write("x".repeat(1_000_000) + "\\n");';

/** Nothing reads the standard error of the program until the test does. */
function begun(t: TestContext, code: string, folder: string) {
  const script = `const folder = process.argv[1]; const report = (value) => process.send(value); ${code}`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, folder], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: { PATH: process.env["PATH"] },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    timeout: 20_000,
  });
  t.after(() => child.kill());
  const stderr = child.stderr ?? assert.fail();
  const next = async (): Promise<unknown> => (await once(child, "message"))[0];
  return { child, stderr, next, ended: once(child, "exit") };
}

/** Asks 100 times for a route that fails, and reports how long the program stood still at most. */
const failing = `const failing = async () => {
    let longest = 0;
    let last = performance.now();
    const watch = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 1);
    const statuses = new Set();
    for (let count = 0; count < 100; count += 1) {
      statuses.add((await ask("/fails", cookie)).status);
      await new Promise((goOn) => setImmediate(goOn));
    }
    clearInterval(watch);
    report({ longest, statuses: [...statuses] });
  };`;

test("an app goes on answering while nobody reads its errors, which all arrive later, and when the reader has closed", async (t) => {
  const route = `import { route } from "@unpublished/sdk";
    export const fails = route("GET /fails", { from: "anyone", limit: "10000 per minute", handle() { throw new Error("no"); } });`;
  const { folder, port } = await pluginApp({ plugins: {}, files: { "routes/fails.ts": route } });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(import.meta.dirname, "../../../../public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  const code = `import { createApp } from "@unpublished/runtime";
    const { write } = process.stderr;
    let link;
    process.stderr.write = function (text, ...given) {
      link ??= /\\/\\.try\\/\\S+/u.exec(text)?.[0];
      return write.call(this, text, ...given);
    };
    const app = await createApp({ folder });
    const ask = (path, cookie = "") =>
      app.fetch(new Request("http://localhost:${port}" + path, { headers: { cookie } }), { address: "127.0.0.1" });
    await ask("/.ready");
    const cookie = (await ask(link)).headers.get("set-cookie").split(";", 1)[0];
    ${fill}
    ${failing}
    await failing();
    process.once("message", async () => { await failing(); await app.close(); process.disconnect(); });`;
  const { child, stderr, next, ended } = begun(t, code, folder);
  const first = (await next()) as { longest: number; statuses: number[] };
  assert.deepEqual(first.statuses, [500]);
  assert.ok(first.longest < 50, `${first.longest} milliseconds`);
  let arrived = "";
  stderr.setEncoding("utf8").on("data", (piece) => {
    arrived += piece;
  });
  const count = () =>
    arrived.match(
      /^ {2}The route GET \/fails had an error that nobody caught\. It was in the request [0-9a-f]{32}\.$/gmu,
    )?.length;
  while (count() !== 100) {
    await once(stderr, "data");
  }
  stderr.destroy();
  child.send("again");
  assert.deepEqual(((await next()) as { statuses: number[] }).statuses, [500]);
  assert.deepEqual(await ended, [0, null]);
});

test("an app with ten problems at its end is gone after a second if nobody reads them, and otherwise all arrive whole", async (t) => {
  const failingAtTheEnd = Array.from({ length: 10 }, (_, index) => [`p${index}`, 'stop() { throw new Error("no"); }']);
  const first = `start() { ${fill} setTimeout(() => { process.send("stops"); process.emit("SIGTERM"); }, 50); }, stop() {}`;
  const { folder } = await pluginApp({ plugins: { first, ...Object.fromEntries(failingAtTheEnd) } });
  const code = 'import { runApp } from "@unpublished/runtime"; await runApp(folder);';

  const unread = begun(t, code, folder);
  await unread.next();
  const from = performance.now();
  assert.deepEqual(await unread.ended, [1, null]);
  const milliseconds = performance.now() - from;
  assert.ok(milliseconds > 900 && milliseconds < 2_000, `${milliseconds} milliseconds`);

  const read = begun(t, code, folder);
  await read.next();
  const lines = (await text(read.stderr)).split("\n");
  assert.deepEqual(await read.ended, [1, null]);
  assert.ok(lines.includes("x".repeat(1_000_000)));
  assert.equal(lines.filter((line) => line === "error plugin.stop_failed").length, 10);
});
