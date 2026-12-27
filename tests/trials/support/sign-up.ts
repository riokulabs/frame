// Runs in a container beside the database of a trial: makes the tables, starts the app in development, signs Ana up with the
// role that it is given, and writes a token of hers. In production the app takes this token, and no mail has to be sent for it.
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const [, , command = "", role = ""] = process.argv;
const env = {
  ...process.env,
  ...{ APP__CORE__ENVIRONMENT: "development", APP__CORE__SIGN_UP: "true", APP__CORE__PORT: "3000" },
};
const url = "http://localhost:3000";
const address = "ana@example.com";

function run(...args: readonly string[]): void {
  const { status, stdout, stderr } = spawnSync(process.execPath, [command, ...args], { env, encoding: "utf8" });
  if (status !== 0) {
    throw new Error(`${args.join(" ")} ended with ${status}:\n${stdout}\n${stderr}`);
  }
}

run("migrate", "expand");
const app = spawn(process.execPath, [command, "start"], { env, stdio: ["ignore", "pipe", "pipe"] });
let shown = "";
for (const stream of [app.stdout, app.stderr]) {
  stream.setEncoding("utf8").on("data", (text: string) => {
    shown += text;
  });
}
async function find(what: RegExp): Promise<string> {
  for (const end = Date.now() + 60_000; Date.now() < end; await pause(100)) {
    const found = what.exec(shown)?.[1];
    if (found !== undefined) {
      return found;
    }
  }
  throw new Error(`The app did not show ${what}:\n${shown}`);
}

const cookies = new Map<string, string>();
async function ask(path: string, body?: object) {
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

await ask(await find(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
await ask("/.auth/sign-up", { address });
const link = await find(/Your code: (\S+)/u);
await ask("/.auth/finish", { link, password: "a password for this trial alone" });
run("member", "add", `--address=${address}`, `--roles=${role}`);
const { secret } = await ask("/api/v1/core/token/create", { name: "trial", scope: "everything" });
app.kill("SIGTERM");
await new Promise((resolve) => app.once("exit", resolve));
process.stdout.write(`token ${secret}\n`);
