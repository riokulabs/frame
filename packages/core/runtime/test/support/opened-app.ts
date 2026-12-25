// Apps with plugins for tests that open them inside the process of the test, and programs that do the same.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { AppError } from "@unpublished/runtime";
import { appWith } from "./example-app.ts";

/** Below the ports that the system gives out by itself. One of those could go to another program before the app has it. */
export async function unusedPort(): Promise<number> {
  const port = randomInt(20_000, 32_000);
  const other = createServer();
  try {
    await once(other.listen(port, "::"), "listening");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
      return unusedPort();
    }
    throw error;
  }
  await new Promise((closed) => other.close(closed));
  return port;
}

const isTaken = (error: unknown, port: number): boolean =>
  error instanceof AppError &&
  error.code === "server.cannot_listen" &&
  error.message.includes(`, port ${port}: EADDRINUSE.`);

/**
 * `start` opens the app in `folder` and listens. Until it listens, another program can take its port: then, and only then,
 * it starts again with the next port that `choose` gives. An attempt that fails has to close what it opened.
 */
export async function listeningIn<Started>(
  folder: string,
  start: () => Promise<Started>,
  choose: () => Promise<number> = unusedPort,
): Promise<{ readonly port: number; readonly started: Started }> {
  const env = join(folder, ".env");
  for (let attempt = 1; ; attempt += 1) {
    const port = await choose();
    const settings = await readFile(env, "utf8");
    await writeFile(env, settings.replace(/^APP__CORE__PORT=.*$/mu, `APP__CORE__PORT=${port}`));
    try {
      return { port, started: await start() };
    } catch (error) {
      if (!isTaken(error, port) || attempt === 5) {
        throw error;
      }
    }
  }
}

/** What the plugins of a test say, in its process. */
export const heard: string[] = [];
Object.assign(globalThis, { heard });

export const envFile = (settings: Readonly<Record<string, string | number>>): string =>
  Object.entries(settings)
    .map(([name, value]) => `${name}=${value}\n`)
    .join("");

interface PluginApp {
  /** The code of each plugin after its key, such as `start() {}`. */
  readonly plugins: Readonly<Record<string, string>>;
  /** What stands in `.env`, beside the port. */
  readonly settings?: Readonly<Record<string, string | number>>;
  /** More files, by their path. */
  readonly files?: Readonly<Record<string, unknown>>;
  /** More of the manifest of each plugin. */
  readonly manifest?: object;
}

/** In development, with a port of its own. Without files of a schema, it needs no database. */
export async function pluginApp({ plugins, settings = {}, files = {}, manifest = {} }: PluginApp) {
  const port = await unusedPort();
  const ofPlugins = Object.entries(plugins).flatMap(([key, code]) => [
    [`node_modules/${key}/package.json`, { type: "module" }],
    [`node_modules/${key}/plugin.manifest.json`, { format: 1, key, module: "./index.js", ...manifest }],
    [`node_modules/${key}/index.js`, `export default { key: "${key}", ${code} };`],
  ]);
  const folder = await appWith({
    "app.config.json": { app: "helpdesk", plugins: Object.keys(plugins) },
    "package.json": { type: "module" },
    ...Object.fromEntries(ofPlugins),
    ...files,
    ".env": envFile({ APP__CORE__ENVIRONMENT: "development", APP__CORE__PORT: port, ...settings }),
  });
  return { folder, port };
}

/** Says `<key> starts` and `<key> stops`. */
export const talking = (key: string, start = "") =>
  `start() { globalThis.heard?.push("${key} starts"); ${start} }, stop() { globalThis.heard?.push("${key} stops"); }`;

/** Runs a program that has `createApp`, `folder` and `report`, which gives the test a value. */
export async function program(code: string, folder: string) {
  const script = `import { createApp } from "@unpublished/runtime";
    const folder = process.argv[1];
    const report = (value) => process.send(value);
    ${code}
    process.disconnect();`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, folder], {
    cwd: import.meta.dirname, // From here, the name of the package is found.
    env: { PATH: process.env["PATH"] },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    timeout: 20_000,
  });
  assert.ok(child.stdout && child.stderr);
  const reports: unknown[] = [];
  let lastReport = 0;
  child.on("message", (value) => {
    reports.push(value);
    lastReport = performance.now();
  });
  const [stdout, stderr, [status, signal]] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);
  return { status, signal, stdout, stderr, reports, endedAfter: performance.now() - lastReport };
}
