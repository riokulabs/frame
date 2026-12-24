// Apps with plugins for tests that open them inside the process of the test, and programs that do the same.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { text } from "node:stream/consumers";
import { appWith } from "./example-app.ts";

export async function unusedPort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  await new Promise((closed) => server.close(closed));
  return port;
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
