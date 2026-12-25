// Starts the help desk of support/first-start as a process of its own, with the provider of accounts that an app really
// uses, and gives visitors who sign up in it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { makeTestDatabase, openDatabase } from "@unpublished/database";
import { freePort } from "../shared/free-port.ts";
import { placeForApp, runIn } from "./guide.ts";

const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
const { password, ...server } = JSON.parse(given);
export const setup = { ...server, tls: false, password: { reveal: () => password } };

/** What the page of this app has its reader do. */
const ofPage = {
  prepare: "node lock.ts && node plan.ts && node finish.ts first && node expand.ts",
  start: ["run.ts"] as readonly string[],
};

/** The app of the page with its tables. `shown` waits for a text in its window. */
export async function startedDesk(t: TestContext, { prepare, start } = ofPage) {
  const app = await placeForApp(t, "help-desk");
  for (const folder of ["fixtures/guide-data", "support/first-start"]) {
    await cp(join(import.meta.dirname, "..", folder), app, { recursive: true });
  }
  const first = server.engine === "postgres" ? "postgres" : "mysql";
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  t.after(remove);
  const port = await freePort();
  const address = Object.entries({ ENGINE: server.engine, HOST: server.host, PORT: server.port, USER: server.user });
  const lines = [...address, ["NAME", name], ["PASSWORD", "env:DB_PASSWORD"], ["TLS", false]];
  const settings = lines.map(([key, value]) => `APP__CORE__DATABASE_${key}=${value}\n`).join("");
  const core = `APP__CORE__ENVIRONMENT=development\nAPP__CORE__SIGN_UP=true\nAPP__CORE__PORT=${port}\n`;
  await writeFile(join(app, ".env"), `${core}${settings}DB_PASSWORD=${password}\n`);
  const made = await runIn(app, prepare);
  assert.equal(made.exitCode, 0, made.output);

  const child = spawn(process.execPath, start, { cwd: app, timeout: 60_000 });
  t.after(() => child.kill());
  let window = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    window += text;
  });
  const shown = async (what: RegExp): Promise<string> => {
    for (;;) {
      const found = what.exec(window)?.[1];
      if (found !== undefined) {
        return found;
      }
      assert.equal(child.exitCode, null, window);
      await once(child.stderr, "data", { signal: AbortSignal.timeout(20_000) });
    }
  };
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close());
  return { app, url: `http://localhost:${port}`, shown, database, name };
}

/** Somebody at this computer, with cookies of their own. `Origin` is sent only where a test names one. */
export async function visitor(url: string, link: string) {
  const cookies = new Map<string, string>();
  async function ask(path: string, body?: object, headers: Readonly<Record<string, string>> = {}) {
    const answer = await fetch(new URL(path, url), {
      headers: {
        Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body && { "Content-Type": "application/json" }),
        ...headers,
      },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      redirect: "manual",
    });
    for (const one of answer.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(one) ?? [];
      cookies.set(name, value);
    }
    const text = await answer.text();
    return { status: answer.status, text, json: text.startsWith("{") ? JSON.parse(text) : {} };
  }
  await ask(link);
  return { ask, cookies };
}
