// Runs `start` as a process of its own, until the app runs or waits. Nothing here sends a signal: the program calls its own
// listener for it.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

/** On a server: in development, the window has a link that is another one each time. */
export const production = {
  ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
  ...{ APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "a key for these tests alone, long" },
};
const notListening = `The app does not listen. It runs in production, and listening there is not built yet.
  On your own computer, write APP__CORE__ENVIRONMENT=development in the file .env of the app.
`;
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
/** What `start` gives for an app that ran and was stopped. */
export const running = { code: 0, stdout: "survey started\nhelpdesk is running\n", stderr: notListening };
