import "../scripts/check/containers/in-container.ts";
// Signals to a program that opened an app: they stay its own, until the app listens.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lockApp } from "@unpublished/kernel";

const inTime = { timeout: 30_000 };

async function appFolder(stop: string): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "app-"));
  const own = join(folder, "node_modules/survey");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(folder, "app.config.json"), '{ "app": "helpdesk", "plugins": ["survey"] }');
  writeFileSync(join(folder, ".env"), "APP__CORE__ENVIRONMENT=development\n");
  writeFileSync(join(own, "package.json"), '{ "type": "module" }');
  writeFileSync(
    join(own, "plugin.manifest.json"),
    '{ "format": 1, "framework": "~0.0.0", "key": "survey", "module": "./index.js" }',
  );
  writeFileSync(join(own, "index.js"), `export default { key: "survey", ${stop} };`);
  assert.ok((await lockApp(folder)).ok);
  return folder;
}

/** A program with an app. `code` can use `app`. It says "ready" at the end. */
async function programWith(
  code: string,
  stop = 'stop() { console.log("survey stops"); }',
): Promise<{ child: ChildProcess; said: () => string; until: (what: string) => Promise<void> }> {
  const script = `import { createApp } from "@unpublished/app";
    const app = await createApp({ folder: process.argv[1] });
    ${code}
    console.log("ready");`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, await appFolder(stop)], {
    cwd: import.meta.dirname,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let text = "";
  child.stdout.setEncoding("utf8").on("data", (more: string) => {
    text += more;
  });
  const until = async (what: string) => {
    while (!text.includes(what)) {
      await once(child.stdout, "data");
    }
  };
  await until("ready\n");
  return { child, said: () => text, until };
}

test("without listen, SIGTERM reaches only the program", inTime, async () => {
  const { child, said, until } = await programWith(`
    process.once("SIGTERM", () => console.log("the program heard it"));
    setInterval(() => {}, 1_000);`);
  child.kill("SIGTERM");
  await until("the program heard it\n");
  // The second one finds no handler, neither of the program nor of the app.
  child.kill("SIGTERM");
  assert.deepEqual(await once(child, "close"), [null, "SIGTERM"]);
  assert.equal(said(), "ready\nthe program heard it\n");
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  test(`after listen, ${signal} closes the app, and the program ends by itself with 0`, inTime, async () => {
    const { child, said } = await programWith("await app.listen();");
    child.kill(signal);
    assert.deepEqual(await once(child, "close"), [0, null]);
    assert.equal(said(), "ready\nsurvey stops\n");
  });
}

/** Its plugin needs a moment to stop, and says when it begins and when it is done. */
const closing = () =>
  programWith(
    `await app.listen();
    app.close().then(() => console.log("closed"), ({ code }) => console.log(code));`,
    `async stop() {
      console.log("stop begins");
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      console.log("survey stops");
    }`,
  );

test("one signal while the program closes the app joins that stop, and breaks nothing off", inTime, async () => {
  const { child, said, until } = await closing();
  await until("stop begins\n");
  child.kill("SIGTERM");
  assert.deepEqual(await once(child, "close"), [0, null]);
  assert.match(said(), /stop begins\n.*survey stops\nclosed\n$/su);
});

test("a second signal cuts the stop off", inTime, async () => {
  const { child, said, until } = await closing();
  await until("stop begins\n");
  child.kill("SIGTERM");
  child.kill("SIGINT");
  await until("app.not_stopped\n");
  assert.doesNotMatch(said(), /survey stops/u);
  await once(child, "close");
});

test("after a signal, a plugin that cannot stop makes the program end with 1, and says why", inTime, async () => {
  const { child } = await programWith("await app.listen();", 'stop() { throw new Error("no luck"); }');
  let problems = "";
  child.stderr?.setEncoding("utf8").on("data", (more: string) => {
    problems += more;
  });
  child.kill("SIGTERM");
  assert.deepEqual(await once(child, "close"), [1, null]);
  assert.match(problems, /The app is closed, and not everything stopped in order\./u);
});

test("after close, the handlers of the app are gone", inTime, async () => {
  const { child, said } = await programWith("await app.listen(); await app.close(); setInterval(() => {}, 1_000);");
  child.kill("SIGTERM");
  assert.deepEqual(await once(child, "close"), [null, "SIGTERM"]);
  assert.equal(said(), "survey stops\nready\n");
});
