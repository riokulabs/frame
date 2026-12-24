// Lets an app in development answer over HTTP (RFC 36 rules 1 to 3, RFC 31 rules 11 to 14).
import type { Asker } from "@unpublished/access";
import { type LoadedApp, safeText } from "@unpublished/contracts";
import {
  type HttpReport,
  type HttpServer,
  type OpenedServer,
  openServer,
  type ServerOptions,
  type ServerSettings,
} from "@unpublished/http";
import { inWords } from "@unpublished/kernel";
import { errorShower, type ShownError } from "../observe/observe.ts";
import type { AppReport } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { signingInOf } from "./accounts.ts";
import { edgesOf } from "./edge-context.ts";
import type { OpenApp } from "./open.ts";
import { write } from "./report.ts";

type NotListening = Extract<OpenedServer, { readonly ok: false }>;
export type ServeProblem = NotListening["problem"];
type Served = { readonly ok: true; readonly server?: HttpServer } | NotListening;

export type WhoAsks = ServerOptions<Asker>["whoAsks"];
/** Of everybody without the cookie of a sign-in. No other way to say who asks is there yet. */
export const nobody: WhoAsks = async () => ({ kind: "nobody", code: "auth.required" });

/** Listens before the first plugin starts. The server is absent if the app may not listen, and then the window says why. */
export async function serve(prepared: PreparedApp, open: OpenApp | undefined, whoAsks: WhoAsks): Promise<Served> {
  const { app } = prepared;
  if (app.mode.mode !== "development") {
    write(2, notListening(app.mode));
    return { ok: true };
  }
  const signingIn = signingInOf(prepared, open);
  const outcome = await openServer<Asker>({
    ...{ core: settingsOf(app), inDevelopment: true, signInCookies: [], whoAsks, report: reporter(app) },
    ...edgesOf(prepared, open, reportAction),
    ...(signingIn && { signingIn }),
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
    signUp: core.get<boolean>("signUp"),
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

/** The text of an error may hold anything, so only its code and its places are shown. The rest is for the log. */
function reportError(what: string, { code, at }: ShownError): void {
  const message = `${what} had an error that nobody caught${code === undefined ? "" : `: ${code}`}.`;
  const where = typeof at === "string" ? [] : [...at];
  write(2, inWords({ code: "system.unexpected", message, where, fix: "look at these places. The app goes on." }));
}
const reportAction = ({ action, error }: AppReport) => reportError(`The action ${safeText(action)}`, error);

function reporter(app: LoadedApp): (entry: HttpReport) => void {
  const show = errorShower(app);
  return (entry) => {
    if (entry.event === "system.unexpected") {
      reportError("edge" in entry ? `The plugin ${safeText(entry.edge)}` : "The server", show(entry.error));
    }
  };
}
