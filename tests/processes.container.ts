import "../scripts/check/containers/in-container.ts";
// One start runs four processes behind one port. The container's first process is another program, as with `--init`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { get } from "node:http";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { appToWorkOn, hello, isThere, main } from "./support/dev.ts";

const inTime = { timeout: 50_000 };

/** Each process says its number as soon as it loads this. */
const routes = `import { setTimeout } from "node:timers/promises";
import { route } from "@unpublished/sdk";
console.log("app=" + process.pid + ".");
const open = { from: "anyone", limit: "100000 per minute" };
export const hello = route("GET /hello", { ...open, handle: () => "hello" });
export const slow = route("GET /slow", { ...open, handle: async () => { console.log("begun"); await setTimeout(1500); return "slow"; } });
export const long = route("GET /long/:letter", { ...open, handle: ({ params }) => {
  for (let count = 0; count < 20; count += 1) console.log(params.letter.repeat(9000));
  return "written";
} });
`;

async function started(t: TestContext) {
  const env = {
    PATH: process.env["PATH"],
    APP__CORE__ENVIRONMENT: "production",
    APP__CORE__HOST: "127.0.0.1",
    APP__CORE__PUBLIC_URL: "https://desk.example.com",
    APP__CORE__APP_KEY: "env:APP_KEY",
    APP_KEY: randomBytes(32).toString("base64"),
    APP__CORE__PROCESSES: "4",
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
  await so(app, "it runs", () => {
    assert.equal(child.exitCode, null, app.text);
    return /^helpdesk is running, with 4 processes$/mu.test(app.text);
  });
  const processes = [...app.text.matchAll(/^app=(\d+)\.$/gmu)].map(([, id]) => Number(id));
  assert.equal(processes.length, 4);
  return { ...app, app, processes };
}

async function so(app: { readonly text: string }, what: string, isSo: () => boolean): Promise<void> {
  const limit = performance.now() + 15_000;
  while (!isSo()) {
    assert.ok(performance.now() < limit, `Not so: ${what}.\n${app.text}`);
    await pause(5);
  }
}

/** Over a connection of its own. The answer, or the code of the error. */
const ask = (path: string): Promise<string> =>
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

test("a stop loses no answer while 32 callers ask without a pause", inTime, async (t) => {
  const { child, ended, processes } = await started(t);
  const answers: string[] = [];
  /** The port stays open for 5 seconds after the signal, so that a proxy in front of the app can notice the stop. */
  let last = Number.POSITIVE_INFINITY;
  const callers = Array.from({ length: 32 }, async () => {
    while (performance.now() < last) {
      answers.push(await ask("/hello"));
    }
  });
  await so({ text: "" }, "all are asking", () => answers.length > 100);
  child.kill("SIGTERM");
  last = performance.now() + 3_000;
  await Promise.all(callers);
  assert.deepEqual([...new Set(answers)], ["hello"]);
  assert.deepEqual(await ended, [0, null]);
  assert.deepEqual(processes.filter(isThere), []);
});

test("what has begun is answered when the first process dies, and then nothing is left", inTime, async (t) => {
  const { app, child, processes } = await started(t);
  const answers = Promise.all(Array.from({ length: 32 }, () => ask("/slow")));
  await so(app, "all have begun", () => app.text.match(/^begun$/gmu)?.length === 32);
  child.kill("SIGKILL");
  assert.deepEqual([...new Set(await answers)], ["slow"]);
  await so(app, "all have ended", () => !processes.some(isThere));
});

test("no line of the log is cut by one of another process", inTime, async (t) => {
  const { app, child, ended } = await started(t);
  const letters = [..."abcdefghijklmnop"];
  assert.deepEqual([...new Set(await Promise.all(letters.map((letter) => ask(`/long/${letter}`))))], ["written"]);
  child.kill("SIGTERM");
  await ended;
  const lines = app.text.split("\n").filter((line) => line.length > 5000);
  assert.equal(lines.length, 16 * 20);
  assert.ok(lines.every((line) => line === line.charAt(0).repeat(9000)));
});
