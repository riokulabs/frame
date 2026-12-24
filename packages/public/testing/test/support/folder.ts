// The folder of an app for a test, and the file that names the server.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { lockApp } from "@unpublished/kernel";
import { setup } from "./relay.ts";

export const packages = join(import.meta.dirname, "../../../..");
export const temporary = mkdtempSync(join(tmpdir(), "test-app-"));
after(() => rmSync(temporary, { recursive: true, force: true }));

export const setups = join(temporary, "setups.json");
writeFileSync(setups, JSON.stringify([setup]));
process.env.APP_TEST_SETUPS_FILE = setups;

/** `files` by their path in the app. What is no text is written as JSON. */
export async function folderWith(files: Readonly<Record<string, unknown>>): Promise<string> {
  const folder = mkdtempSync(join(temporary, "app-"));
  for (const [file, content] of Object.entries(files)) {
    const path = join(folder, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  }
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(packages, "public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  await lockApp(folder);
  return folder;
}
