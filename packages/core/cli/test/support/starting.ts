// Runs `start` as a process of its own, until the app runs or waits. Nothing here sends a signal: the program calls its own
// listener for it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { fileURLToPath } from "node:url";

/** On a server: in development, the window has a link that is another one each time. */
export const production = {
  ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
  ...{ APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "a key for these tests alone, long" },
};
export async function freePort(): Promise<string> {
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const { port } = free.address() as AddressInfo;
  free.close();
  await once(free, "close");
  return String(port);
}
const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
const listener = `process.stdin.once("data", () => process.emit("SIGTERM")).unref();`;
/** Once the app runs, `whileRunning` is called. Then, or once it waits, the program gets what a server sends to stop it. */
export async function start(app: string, variables: Readonly<Record<string, string>>, whileRunning = () => {}) {
  const hook = `data:text/javascript,${encodeURIComponent(listener)}`;
  const child = spawn(process.execPath, ["--import", hook, main, "start"], {
    cwd: app,
    env: variables,
    timeout: 20_000,
  });
  const output = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
      if (output.stdout.endsWith("is running\n") && !child.stdin.writableEnded) {
        whileRunning();
        child.stdin.end("stop");
      } else if (/^waiting .*\n {2}Fix: .*\n$/su.test(output.stderr) && !child.stdin.writableEnded) {
        child.stdin.end("stop");
      }
    });
  }
  child.stdin.on("error", () => {}); // It may have ended.
  const [code] = await once(child, "close");
  return { code, ...output };
}
/** At a free port. Until the app listens, another program can take it: then, and only then, it starts with another one. */
export async function startAnywhere(
  app: string,
  variables: Readonly<Record<string, string>>,
  whileRunning?: () => void,
  choose = freePort,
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
/** What it gives for an app that ran and was stopped. */
export const running = { code: 0, stdout: "survey started\nhelpdesk is running\n", stderr: "" };
/** In production. The entry of the log that it listens comes first, and is looked at here. */
export async function startOnServer(
  app: string,
  variables: Readonly<Record<string, string>>,
  whileRunning?: () => void,
) {
  const { port, stdout, ...rest } = await startAnywhere(app, { ...production, ...variables }, whileRunning);
  const [entry = "", ...lines] = stdout.split("\n");
  const { event, values } = JSON.parse(entry);
  assert.deepEqual([event, values], ["server.listening", { port: Number(port) }]);
  return { ...rest, stdout: lines.join("\n") };
}
