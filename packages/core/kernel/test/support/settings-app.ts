// An app with two plugins that take settings, and what reading its settings gives in short.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import type { PluginManifest, Settings } from "@unpublished/contracts";
import { type Environment, readSettings } from "../../src/settings/settings.ts";

export const folder = mkdtempSync(join(tmpdir(), "settings-"));
after(() => rmSync(folder, { recursive: true }));

let made = 0;
/** Writes the file on the computer that `APP_SETTINGS_FILE` names. */
export function fileWith(content: string | Uint8Array): string {
  const path = join(folder, `settings-${made++}.json`);
  writeFileSync(path, content);
  return path;
}

export const noPipes = process.platform === "win32" ? "Windows has no such pipes" : false;

/** A pipe with a name. Nobody writes to it yet. */
export function pipe(): string {
  const path = join(folder, `pipe-${made++}`);
  execFileSync("mkfifo", [path]);
  return path;
}

const manifest = (key: string, properties: object, required: string[] = []): PluginManifest => ({
  format: 1,
  framework: "~0.0.0",
  key,
  module: "./index.js",
  settings: { type: "object", properties, required },
});
/** The keys are not the names of the packages. */
export const manifests = new Map<string, PluginManifest>([
  [
    "@kite/mail",
    manifest("mail-a", {
      host: { type: "string" },
      port: { type: "integer", minimum: 1, maximum: 65535, default: 587 },
      rate: { type: "number" },
      isOpen: { type: "boolean" },
      hosts: { type: "array", items: { type: "string" }, maxItems: 20 },
      password: { type: "string", secret: true },
    }),
  ],
  ["@kite/survey", manifest("survey", { delayHours: { type: "integer" } })],
]);
export const manifestWith = manifest;

export interface Places {
  config?: unknown;
  file?: string | Uint8Array;
  environment?: Environment;
  plugins?: ReadonlyMap<string, PluginManifest>;
}
/** `config` is what stands under `settings` in the configuration. */
export async function read({ config, file, environment, plugins = manifests }: Places) {
  const path = file === undefined ? undefined : fileWith(file);
  const outcome = await readSettings(
    config === undefined ? {} : { settings: config as Record<string, unknown> },
    plugins,
    path === undefined ? { ...environment } : { ...environment, APP_SETTINGS_FILE: path },
  );
  return { outcome, path: path ?? "" };
}

/** Each setting that has a value, with what the plugin gets. */
const valuesIn = (settings: Settings | undefined) =>
  Object.fromEntries(
    Object.keys(JSON.parse(JSON.stringify(settings ?? {}))).map((name) => [name, { value: settings?.get(name) }]),
  );

/** The values of one plugin, or the problems. */
export async function valuesOf(places: Places, plugin = "@kite/mail"): Promise<unknown> {
  const { outcome } = await read(places);
  return outcome.ok ? valuesIn(outcome.settings.get(plugin)) : outcome.problems;
}

/** Each problem as its code and its place. `FILE` stands for the path of the file. */
export async function placesOf(places: Places): Promise<string[]> {
  const { outcome, path } = await read(places);
  return outcome.ok
    ? []
    : outcome.problems.map(({ code, where }) => `${code} ${where.join()}`.replace(path === "" ? "\0" : path, "FILE"));
}
