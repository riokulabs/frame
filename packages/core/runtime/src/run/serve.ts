// Lets an app in development answer over HTTP (RFC 36 rules 1 to 3, RFC 31 rules 11 to 14). So far nobody gets in.
import type { LoadedApp } from "@unpublished/contracts";
import {
  type HttpReport,
  type HttpServer,
  type OpenedServer,
  openServer,
  type ServerSettings,
} from "@unpublished/http";
import { inWords } from "@unpublished/kernel";
import { errorShower } from "../observe/observe.ts";
import { write } from "./report.ts";

type NotListening = Extract<OpenedServer, { readonly ok: false }>;
export type ServeProblem = NotListening["problem"];
type Served = { readonly ok: true; readonly server?: HttpServer } | NotListening;

/** Listens before the first plugin starts. The server is absent if the app may not listen, and then the window says why. */
export async function serve(app: LoadedApp): Promise<Served> {
  if (app.mode.mode !== "development") {
    write(2, notListening(app.mode));
    return { ok: true };
  }
  const outcome = await openServer<never>({
    ...{ core: settingsOf(app), inDevelopment: true, edges: [], signInCookies: [], report: reporter(app) },
    whoAsks: async () => ({ kind: "nobody", code: "auth.required" }),
    // Nobody is known, so nothing asks for these.
    ...{ find: async () => undefined, memberOf: async () => undefined },
    contextOf() {
      throw new TypeError("Nobody can use an edge yet.");
    },
  });
  if (outcome.ok) {
    write(2, `${outcome.server.window}\n`); // Standard error is no log (RFC 31 rule 13).
  }
  return outcome;
}

function settingsOf({ core }: LoadedApp): ServerSettings {
  const publicUrl = core.get<string | undefined>("publicUrl");
  const workspaceHost = core.get<string | undefined>("workspaceHost");
  return {
    ...{ host: core.get<string>("host"), port: core.get<number>("port"), workspaces: "one", allowOrigins: [] },
    ...{ workspaceHeader: core.get<boolean>("workspaceHeader"), bodyLimit: core.get<number>("bodyLimit") },
    ...(publicUrl !== undefined && { publicUrl }),
    ...(workspaceHost !== undefined && { workspaceHost }),
  };
}

function notListening({ because = "environment" }: LoadedApp["mode"]): string {
  const why =
    because === "environment" ? "" : `, because core.${because} comes from another place than the word "development"`;
  const change =
    because === "environment"
      ? "write APP__CORE__ENVIRONMENT=development in the file .env of the app."
      : `write core.${because} in the same place as that word.`;
  return `The app does not listen. It runs in production${why}, and listening there is not built yet.\n  On your own computer, ${change}\n`;
}

/** Its text may hold anything, so only the code and the places are shown. The rest is for the log. */
function reporter(app: LoadedApp): (entry: HttpReport) => void {
  const show = errorShower(app);
  return (entry) => {
    if (entry.event === "system.unexpected") {
      const { code, at } = show(entry.error);
      const message = `The server had an error that nobody caught${code === undefined ? "" : `: ${code}`}.`;
      const where = typeof at === "string" ? [] : [...at];
      write(2, inWords({ code: entry.event, message, where, fix: "look at these places. The app goes on." }));
    }
  };
}
