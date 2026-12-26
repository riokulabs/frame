// Whether the app in a folder runs in development, before anything of it is started (RFC 54 rule 1, RFC 55 rule 2).
import { join } from "node:path";
import { readApp, readCore } from "@unpublished/kernel";

type Problems = Extract<Awaited<ReturnType<typeof readApp>>, { ok: false }>["problems"];
export type FoundMode =
  | { readonly ok: true; readonly app: string; readonly isDevelopment: boolean }
  | { readonly ok: false; readonly problems: Problems | ReadonlyArray<Problems[number]> };

/** Runs no code of the app, and follows no secret. */
export async function modeIn(folder: string): Promise<FoundMode> {
  const read = await readApp(folder);
  if (!read.ok) {
    return { ok: false, problems: read.problems };
  }
  const { app, settings = {} } = read.app.config;
  const core = await readCore({ settings, envFile: join(folder, ".env") }, process.env);
  return core.ok
    ? { ok: true, app, isDevelopment: core.mode.mode === "development" }
    : { ok: false, problems: core.problems };
}
