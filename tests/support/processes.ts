// An app in production with several processes, for the tests in a container. It has no collection, so it needs no database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { get } from "node:http";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { appToWorkOn, hello, main } from "./dev.ts";

/** Each process says its number as soon as it loads this. */
const routes = `import { setTimeout } from "node:timers/promises";
import { route } from "@unpublished/sdk";
console.log("app=" + process.pid + ".");
const open = { from: "anyone", limit: "100000 per minute" };
export const hello = route("GET /hello", { ...open, handle: () => "hello" });
export const slow = route("GET /slow", { ...open, handle: async () => { console.log("begun"); await setTimeout(1500); return "slow"; } });
export const loop = route("GET /loop", { ...open, handle: () => { console.log("looping"); for (;;) {} } });
export const long = route("GET /long/:letter", { ...open, handle: ({ params }) => {
  for (let count = 0; count < 20; count += 1) console.log(params.letter.repeat(9000));
  return "written";
} });
`;

/** It has been started, and may not run yet. */
export async function begun(t: TestContext, count = 4) {
  const env = {
    PATH: process.env["PATH"],
    APP__CORE__ENVIRONMENT: "production",
    APP__CORE__HOST: "127.0.0.1",
    APP__CORE__PUBLIC_URL: "https://desk.example.com",
    APP__CORE__APP_KEY: "env:APP_KEY",
    APP_KEY: randomBytes(32).toString("base64"),
    APP__CORE__PROCESSES: String(count),
    NODE_OPTIONS: "--max-old-space-size=48", // The container has too little memory for four of the usual size.
  };
  const cwd = await appToWorkOn({
    [hello]: routes,
    ".env": "",
    "package.json": '{ "type": "module", "version": "1.0.0" }',
  });
  const child = spawn(process.execPath, [main, "start"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill("SIGKILL"));
  const app = { child, text: "", ended: once(child, "close") };
  for (const output of [child.stdout, child.stderr]) {
    output.setEncoding("utf8").on("data", (more: string) => {
      app.text += more;
    });
  }
  return app;
}

export async function started(t: TestContext, count = 4) {
  const app = await begun(t, count);
  await so(app, "it runs", () => {
    assert.equal(app.child.exitCode, null, app.text);
    return app.text.includes('"event":"processes.running"');
  });
  const processes = processesIn(app.text);
  assert.equal(processes.length, count);
  return { ...app, app, processes };
}

export async function so(
  app: { readonly text: string },
  what: string,
  isSo: () => boolean,
  seconds = 15,
): Promise<void> {
  const limit = performance.now() + seconds * 1_000;
  while (!isSo()) {
    assert.ok(performance.now() < limit, `Not so: ${what}.\n${app.text}`);
    await pause(5);
  }
}

/** Every process that ever ran the app. */
export const processesIn = (text: string) => [...text.matchAll(/^app=(\d+)\.$/gmu)].map(([, id]) => Number(id));

/** Over a connection of its own. The answer, or the code of the error. */
export const ask = (path: string): Promise<string> =>
  new Promise((resolve) => {
    const failed = (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message);
    get(`http://127.0.0.1:3000${path}`, { agent: false }, (answer) => {
      let text = "";
      answer
        .setEncoding("utf8")
        .on("data", (more: string) => {
          text += more;
        })
        .on("end", () => resolve(text))
        .on("error", failed);
    }).on("error", failed);
  });
