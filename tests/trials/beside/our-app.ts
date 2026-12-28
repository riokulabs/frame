// Our app in development, for the scripts that run in a container beside the database: nobody can sign in in production yet, and
// no mail has to be sent here.
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { names } from "./world.ts";

const [, , command = ""] = process.argv;
const env = {
  ...process.env,
  ...{ APP__CORE__ENVIRONMENT: "development", APP__CORE__SIGN_UP: "true", APP__CORE__PORT: "3000" },
};
export const url = "http://localhost:3000";
export const password = process.env[names.password] ?? "";

/** A command of the framework. */
export function run(...args: readonly string[]): void {
  const { status, stdout, stderr } = spawnSync(process.execPath, [command, ...args], { env, encoding: "utf8" });
  if (status !== 0) {
    throw new Error(`${args.join(" ")} ended with ${status}:\n${stdout}\n${stderr}`);
  }
}

let shown = "";
/** Starts it. Gives the link that opens it, and what ends it. */
export async function startApp(): Promise<{ readonly link: string; stop(): Promise<void> }> {
  const app = spawn(process.execPath, [command, "start"], { env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) {
    stream.setEncoding("utf8").on("data", (text: string) => {
      shown += text;
    });
  }
  return {
    link: await find(/(http:\/\/localhost:\d+\/\.try\/\S+)/u),
    async stop() {
      app.kill("SIGTERM");
      await new Promise((resolve) => app.once("exit", resolve));
    },
  };
}
/** Waits for something that the app shows. */
export async function find(what: RegExp): Promise<string> {
  for (const end = Date.now() + 60_000; Date.now() < end; await pause(50)) {
    const found = what.exec(shown)?.[1];
    if (found !== undefined) {
      return found;
    }
  }
  throw new Error(`The app did not show ${what}:\n${shown.slice(-5_000)}`);
}

/** One person with the cookies of a browser. */
export class Browser {
  readonly #cookies = new Map<string, string>();

  async ask(path: string, body?: object) {
    const answer = await fetch(new URL(path, url), {
      headers: {
        ...{ Origin: url, Cookie: [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; ") },
        ...(body && { "Content-Type": "application/json" }),
      },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      redirect: "manual",
    });
    for (const one of answer.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(one) ?? [];
      this.#cookies.set(name, value);
    }
    const text = await answer.text();
    if (answer.status >= 400) {
      throw new Error(`${path} was answered with ${answer.status}: ${text}`);
    }
    return text.startsWith("{") ? JSON.parse(text) : {};
  }
}
