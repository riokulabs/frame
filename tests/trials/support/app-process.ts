// The app in development, in a container beside its database, and somebody who uses it.
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const env = {
  ...process.env,
  ...{ APP__CORE__ENVIRONMENT: "development", APP__CORE__SIGN_UP: "true", APP__CORE__PORT: "3000" },
};
export const url = "http://localhost:3000";

export function run(command: string, ...args: readonly string[]): void {
  const { status, stdout, stderr } = spawnSync(process.execPath, [command, ...args], { env, encoding: "utf8" });
  if (status !== 0) {
    throw new Error(`${args.join(" ")} ended with ${status}:\n${stdout}\n${stderr}`);
  }
}

/** Starts it. `find` waits until the app has shown something, and gives the part in brackets. */
export function startApp(command: string) {
  const app = spawn(process.execPath, [command, "start"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let shown = "";
  for (const stream of [app.stdout, app.stderr]) {
    stream.setEncoding("utf8").on("data", (text: string) => {
      shown += text;
    });
  }
  return {
    async find(what: RegExp): Promise<string> {
      for (const end = Date.now() + 60_000; Date.now() < end; await pause(100)) {
        const found = what.exec(shown)?.[1];
        if (found !== undefined) {
          return found;
        }
      }
      throw new Error(`The app did not show ${what}:\n${shown}`);
    },
    async stop(): Promise<void> {
      app.kill("SIGTERM");
      await new Promise((resolve) => app.once("exit", resolve));
    },
  };
}

const cookies = new Map<string, string>();
/** As a browser does it, with its cookies. */
export async function ask(path: string, body?: object) {
  const answer = await fetch(new URL(path, url), {
    headers: {
      ...{ Origin: url, Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") },
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
    redirect: "manual",
  });
  for (const one of answer.headers.getSetCookie()) {
    const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(one) ?? [];
    cookies.set(name, value);
  }
  const text = await answer.text();
  if (answer.status >= 400) {
    throw new Error(`${path} was answered with ${answer.status}: ${text}`);
  }
  return text.startsWith("{") ? JSON.parse(text) : {};
}

/** Somebody who has signed up with this address, and has this role. */
export async function signUp(
  command: string,
  { find }: Pick<ReturnType<typeof startApp>, "find">,
  { address, password, role }: { readonly address: string; readonly password: string; readonly role: string },
): Promise<void> {
  await ask(await find(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
  await ask("/.auth/sign-up", { address });
  const link = await find(/Your code: (\S+)/u);
  await ask("/.auth/finish", { link, password });
  run(command, "member", "add", `--address=${address}`, `--roles=${role}`);
}
