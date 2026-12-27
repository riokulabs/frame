// Small plugins in a temporary folder. Node.js keeps a module once it is loaded, so each one gets a folder of its own.
import { execFileSync } from "node:child_process";
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import type { PluginManifest } from "@unpublished/contracts";

export interface TestPlugin {
  name: string;
  folder: string;
  manifest: PluginManifest;
}

export const root = realpathSync(mkdtempSync(join(tmpdir(), "load-plugins-")));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));

let count = 0;

export function writeFiles(folder: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

/** A new folder below the temporary one. `below` may add more folders. */
export function newFolder(below = ""): string {
  count += 1;
  const folder = join(root, String(count), below);
  mkdirSync(folder, { recursive: true });
  return folder;
}

/** A pipe with a name. Whoever wrongly waits for it is let go after the test, or the run would never end. */
export function makePipe(path: string): void {
  execFileSync("mkfifo", [path]);
  after(() => closeSync(openSync(path, constants.O_RDWR | constants.O_NONBLOCK)));
}

export const pluginIn = (folder: string, name = "survey", module = "./index.js"): TestPlugin => ({
  name,
  folder,
  manifest: { format: 1, framework: "~0.0.0", key: "survey", module },
});

/** A plugin that is an ES module with this code. */
export function plugin(code: string, name = "survey"): TestPlugin {
  const folder = newFolder();
  writeFiles(folder, { "package.json": '{ "type": "module" }', "index.js": code });
  return pluginIn(folder, name);
}
