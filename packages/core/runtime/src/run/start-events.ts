// What has started, for whoever develops the app: the app, its database, its plugins, and what is not as usual.
import { join } from "node:path";
import { type Database, serverVersionOf } from "@unpublished/database";
import { versionIn } from "@unpublished/kernel";
import type { Log, WindowLog } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { fitsAsVersion } from "./release.ts";

/** Its packages share one version. */
const framework = join(import.meta.dirname, "../..");

/** `none` if there is no version, or one in another form: it could be any text. */
const shownVersion = (version: string | null | undefined): string =>
  version != null && fitsAsVersion(version) ? version : "none";
const versionOf = async (folder: string) => shownVersion(await versionIn(folder));

type StartEvent =
  "start.app" | "start.database" | "start.plugin" | "start.sign_up_off" | "start.hook_rests" | "security.allowed";
interface Started {
  readonly event: StartEvent;
  readonly values: Readonly<Record<string, string>>;
  readonly plugin?: string;
}

/** Reads the versions now. It is told once the app is running, in this order. */
export async function readStart(
  { app, resting }: PreparedApp,
  database: Database | undefined,
): Promise<readonly Started[]> {
  const versionsOfPlugins = app.plugins.map(
    async ({ key, folder }): Promise<Started> => ({
      ...{ event: "start.plugin", plugin: key },
      values: { version: await versionOf(folder) },
    }),
  );
  const values = {
    ...{ app: app.config.app, version: await versionOf(app.folder), framework: await versionOf(framework) },
    mode: app.mode.mode,
  };
  const setting = "core.signUp";
  const isOpen = app.core.get<boolean>("signUp");
  return [
    { event: "start.app", values },
    ...(database === undefined
      ? []
      : [
          {
            event: "start.database" as const,
            values: { engine: database.engine, version: shownVersion(serverVersionOf(database)) },
          },
        ]),
    ...(await Promise.all(versionsOfPlugins)),
    ...(isOpen ? [] : [{ event: "start.sign_up_off" as const, values: { setting } }]),
    ...resting.map(({ id, on }) => ({
      event: "start.hook_rests" as const,
      values: { hook: id, ...(on !== undefined && { on }) },
    })),
    ...(isOpen ? [{ event: "security.allowed" as const, values: { setting } }] : []),
  ];
}

export function tellStart(window: WindowLog, started: readonly Started[]): void {
  for (const { event, values, ...about } of started) {
    if (event === "security.allowed") {
      window.tell(event, { setting: "core.signUp" });
    } else {
      const more = event === "start.database" ? { targetLeftOut: true } : {}; // Whoever needs its name asks the settings.
      window.add(event, { ...about, values: { ...values, ...more } });
    }
  }
}

export function addStart(log: Log, started: readonly Started[]): void {
  for (const { event, ...about } of started) {
    if (event !== "security.allowed") {
      log.add(event, about); // That one stands there already: before the app listens, with the role.
    }
  }
}
