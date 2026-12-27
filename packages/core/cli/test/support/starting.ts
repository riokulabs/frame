// Runs `start` as a process of its own, until the app runs or waits. Nothing here sends a signal: the program calls its own
// listener for it. In development, the process of the app does, once a file is there.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "../../../../../tests/shared/free-port.ts";

/** On a server: in development, the window has a link that is another one each time. */
export const production = {
  ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
  ...{ APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "a key for these tests alone, long" },
};
const main = fileURLToPath(new URL("../../dist/command.js", import.meta.url));
const listener = `
  if (process.argv[1].endsWith("app-in-child.js")) {
    const { existsSync } = await import("node:fs");
    const look = setInterval(() => {
      if (existsSync("stop-now")) {
        clearInterval(look);
        process.emit("SIGTERM");
      }
    }, 10);
  } else {
    process.stdin.once("data", () => process.emit("SIGTERM")).unref();
  }`;
/** Once the app runs, `whileRunning` is called. After that, or once it waits, the program gets what a server sends to stop it. */
export async function start(
  app: string,
  variables: Readonly<Record<string, string>>,
  whileRunning: () => void | Promise<void> = () => {},
) {
  const hook = `data:text/javascript,${encodeURIComponent(listener)}`;
  const child = spawn(process.execPath, ["--import", hook, main, "start"], {
    cwd: app,
    env: variables,
    timeout: 20_000,
  });
  const file = join(app, "stop-now");
  const stop = () => {
    if (variables["APP__CORE__ENVIRONMENT"] === "development") {
      writeFileSync(file, "");
      child.stdin.end();
    } else {
      child.stdin.end("stop");
    }
  };
  const output = { stdout: "", stderr: "" };
  let own: Promise<void> | undefined;
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
      if (/is running at .*\n$|"event":"app\.running".*\n$/u.test(output.stdout) && own === undefined) {
        own = (async () => whileRunning())().finally(stop);
        own.catch(() => {}); // Heard below, once the program has ended.
      } else if (/^waiting .*\n {2}Fix: .*\n$/su.test(output.stderr) && !child.stdin.writableEnded) {
        stop();
      }
    });
  }
  child.stdin.on("error", () => {}); // It may have ended.
  const [code] = await once(child, "close");
  await own;
  rmSync(file, { force: true });
  return { code, ...output };
}
/** At a free port. Until the app listens, another program can take it: then, and only then, it starts with another one. */
export async function startAnywhere(
  app: string,
  variables: Readonly<Record<string, string>>,
  whileRunning?: () => void | Promise<void>,
  choose = async () => String(await freePort()),
) {
  for (let attempt = 1; ; attempt += 1) {
    const port = await choose();
    const ended = await start(app, { ...variables, APP__CORE__PORT: port }, whileRunning);
    const isTaken =
      ended.stderr.includes("error server.cannot_listen\n") && ended.stderr.includes(`, port ${port}: EADDRINUSE.`);
    if (!isTaken || attempt === 5) {
      return { port, ...ended };
    }
  }
}
/** What an app in production wrote: the entries of its log, without their time, and the text beside them. */
export function partsOf(stdout: string) {
  const lines = stdout.split("\n");
  const entries = lines.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  return {
    entries: entries.map(({ time: _, ...entry }) => entry),
    text: lines.filter((line) => !line.startsWith("{")).join("\n"),
  };
}
/** What it gives for an app that ran and was stopped. */
export const running = { code: 0, stdout: "survey started\n", stderr: "" };
/** In production. The log stands in the output too: that the app listens is looked at here, and gives its text alone. */
export async function startOnServer(
  app: string,
  variables: Readonly<Record<string, string>>,
  whileRunning?: () => void | Promise<void>,
) {
  const { port, stdout, ...rest } = await startAnywhere(app, { ...production, ...variables }, whileRunning);
  const { entries, text } = partsOf(stdout);
  const { event, values } = entries.find((entry) => entry.event === "server.listening") ?? {};
  assert.deepEqual([event, values], ["server.listening", { port: Number(port) }]);
  return { ...rest, stdout: text };
}
