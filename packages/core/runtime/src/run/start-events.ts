// What has started, for whoever develops the app: the app, its database, its plugins, and what is not as usual.
import { join } from "node:path";
import { type Database, serverVersionOf } from "@unpublished/database";
import { versionIn } from "@unpublished/kernel";
import type { WindowLog } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { fitsAsVersion } from "./release.ts";

/** Its packages share one version. */
const framework = join(import.meta.dirname, "../..");

/** `none` if there is no version, or one in another form: it could be any text. */
const shownVersion = (version: string | null | undefined): string =>
  version != null && fitsAsVersion(version) ? version : "none";
const versionOf = async (folder: string) => shownVersion(await versionIn(folder));

/** Reads the versions now. What it gives tells the window all of it, in this order, once the app is running. */
export async function readStart(
  { app, resting }: PreparedApp,
  database: Database | undefined,
): Promise<(window: WindowLog) => void> {
  const [version, ofFramework, plugins] = await Promise.all([
    versionOf(app.folder),
    versionOf(framework),
    Promise.all(app.plugins.map(async ({ key, folder }) => ({ key, version: await versionOf(folder) }))),
  ]);
  const setting = "core.signUp";
  return (window) => {
    window.tell("start.app", {
      ...{ app: app.config.app, version, framework: ofFramework, mode: app.mode.mode },
    });
    if (database !== undefined) {
      const server = { engine: database.engine, version: shownVersion(serverVersionOf(database)) };
      window.tell("start.database", { ...server, targetLeftOut: true });
    }
    for (const { key, version: ofPlugin } of plugins) {
      window.tell("start.plugin", { version: ofPlugin }, { plugin: key });
    }
    const isOpen = app.core.get<boolean>("signUp");
    if (!isOpen) {
      window.tell("start.sign_up_off", { setting });
    }
    for (const { id, on } of resting) {
      window.tell("start.hook_rests", { hook: id, ...(on !== undefined && { on }) });
    }
    if (isOpen) {
      window.tell("security.allowed", { setting });
    }
  };
}
