// An app that runs as a process of its own, on a database of its own, and what a test asks it over HTTP. Nothing here
// sends a signal: the code in that process calls the listeners for it, when a test writes to its input.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import type { TestContext } from "node:test";
import { expand, makeTestDatabase, openDirectory, readHistory } from "@unpublished/database";
import { engine, first, server, setup, watched } from "./watched-server.ts";

export const development = { APP__CORE__ENVIRONMENT: "development" };

/** The settings of an app whose database is at this port of this computer. */
export const variablesFor = (name: string, port: number) => ({
  ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_NAME: name },
  ...{ APP__CORE__DATABASE_PORT: String(port), APP__CORE__DATABASE_USER: server.user },
  ...{
    APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD",
    DB_PASSWORD: server.password,
    APP__CORE__DATABASE_TLS: "false",
  },
});

/** Of a database that has the migrations of the app. All stand in one place, so the app can be in development. */
export async function addressFor(t: TestContext, app: string) {
  const { name, remove } = await makeTestDatabase({ ...setup, name: first });
  t.after(remove);
  const read = await readHistory(app);
  assert.ok(read.ok);
  const outcome = await expand({ database: { ...setup, name }, history: read.history });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { port, ...between } = await watched(t, server);
  const workspaces = async () => {
    const directory = await openDirectory({ ...setup, name });
    return directory.list().finally(directory.close);
  };
  return { variables: variablesFor(name, port), ...between, workspaces, name };
}

/** Below the ports that the system gives out by itself. One of those could go to another test before it is opened again. */
export async function freePort(): Promise<number> {
  const port = randomInt(20_000, 32_000);
  const other = createServer();
  try {
    await once(other.listen(port, "::"), "listening");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
      return freePort();
    }
    throw error;
  }
  await new Promise((closed) => other.close(closed));
  return port;
}

/** The line of an app in development, without its port and the time that it took. */
export const plainStart = (stdout: string) =>
  stdout.replace(/(?<=is running at http:\/\/localhost:)\d+, after \d+\.\d(?= seconds$)/mu, "<port>, after <time>");
export const isRunning = "helpdesk is running at http://localhost:<port>, after <time> seconds\n";

const start = 'import { runApp } from "@unpublished/runtime"; await runApp(process.argv[1]);';
/** A process that runs the app. `said` waits until it wrote this text. */
export function run(
  t: TestContext,
  app: string,
  port: number,
  variables: Readonly<Record<string, string>>,
  script = start,
) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: { PATH: process.env["PATH"], APP__CORE__PORT: String(port), ...variables },
    timeout: 20_000,
  });
  t.after(() => child.kill());
  const output = { stdout: "", stderr: "" };
  const ended = once(child, "close").then(([status]) => ({ status, ...output }));
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
    });
  }
  child.stdin.on("error", () => {}); // It may have ended.
  const said = async (text: string, where: "stdout" | "stderr" = "stdout") => {
    while (!output[where].includes(text)) {
      await Promise.race([
        once(child[where], "data"),
        ended.then(() => assert.fail(`It ended: ${JSON.stringify(output)}`)),
      ]);
    }
  };
  return { output, ended, said, tell: (line = "on") => child.stdin.write(`${line}\n`) };
}

export async function get(
  port: number,
  path: string,
  headers: Readonly<Record<string, string>> = {},
  method = "GET",
  sent = "",
) {
  const asking = request({ host: "127.0.0.1", port, path, method, agent: false, headers });
  asking.end(sent);
  const [response] = await once(asking, "response");
  let body = "";
  for await (const part of response.setEncoding("utf8")) {
    body += part;
  }
  return { status: response.statusCode, body, headers: response.headers };
}
/** What the system says to a connection. */
export async function connected(host: string, port: number): Promise<string> {
  const socket = connect(port, host);
  return new Promise<string>((resolve) => {
    socket
      .on("connect", () => resolve("connected"))
      .on("error", (error) => {
        resolve("code" in error ? String(error.code) : error.message);
      });
  }).finally(() => socket.destroy());
}
