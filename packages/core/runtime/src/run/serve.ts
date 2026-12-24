// Lets an app answer over HTTP (RFC 36 rules 1 to 3, RFC 31 rules 11 to 14, RFC 47 rules 1, 2, 4 and 9, RFC 54
// rules 2, 8 and 18).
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
import {
  errorShower,
  type Log,
  type LogOptions,
  makeLog,
  makeWindowLog,
  type Output,
  type ShownError,
} from "../observe/observe.ts";
import type { AppReport } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { signingInOf } from "./accounts.ts";
import { edgesOf } from "./edge-context.ts";
import type { OpenApp } from "./open.ts";
import { releaseOf } from "./release.ts";
import { report, runningInWords, write } from "./report.ts";

type NotListening = Extract<OpenedServer, { readonly ok: false }>;
export type ServeProblem = NotListening["problem"];
interface Serving {
  readonly ok: true;
  readonly server: HttpServer;
  /** The log, or the events for the window. In development without a window there is neither. */
  readonly log?: Log;
  /** Says that the app is running. */
  readonly sayRunning: () => void;
}
type Served = Serving | NotListening;

export type WhoAsks = ServerOptions<Asker>["whoAsks"];
/** Of everybody without the cookie of a sign-in: whoever comes with a token (RFC 39 rule 6). */
const byToken =
  (open: OpenApp | undefined): WhoAsks =>
  async ({ bearer }) => {
    if (open === undefined || bearer === undefined) {
      return { kind: "nobody", code: "auth.required" };
    }
    const answer = await open.tokens.whoAsks(bearer);
    return "code" in answer ? { kind: "nobody", code: answer.code } : answer;
  };

/**
 * Listens before the first plugin starts. Whoever ends the process ends the log before. `events` is the pipe of the window,
 * and counts in development alone.
 */
export async function serve(
  prepared: PreparedApp,
  open: OpenApp | undefined,
  whoAsks: WhoAsks = byToken(open),
  events?: Output,
): Promise<Served> {
  const { app } = prepared;
  const inDevelopment = app.mode.mode === "development";
  const log = inDevelopment ? undefined : makeLog(await aboutLog(prepared));
  const signingIn = signingInOf(prepared, open);
  const outcome = await openServer<Asker>({
    ...{ core: settingsOf(app), inDevelopment, signInCookies: [], whoAsks, report: reporter(app, log) },
    ...edgesOf(prepared, open, reportAction),
    ...(signingIn && { signingIn }),
  });
  if (!outcome.ok) {
    return outcome;
  }
  const { server } = outcome;
  if (log !== undefined || server.window === undefined) {
    log?.add("server.listening", { values: { port: app.core.get<number>("port") } });
    return { ok: true, server, ...(log && { log }), sayRunning: () => write(1, runningInWords(app.config.app)) };
  }
  const link = linkIn(server.window);
  const running = () => ({ milliseconds: Math.round(performance.now()), address: new URL(link).origin });
  if (events === undefined) {
    write(2, `${server.window}\n`); // Standard error is no log (RFC 31 rule 13).
    return { ok: true, server, sayRunning: () => write(1, runningInWords(app.config.app, running())) };
  }
  const window = makeWindowLog({ ...(await aboutLog(prepared)), output: events });
  const sayRunning = () => {
    window.tell("window.link", { link });
    window.tell("app.running", running());
  };
  return { ok: true, server, log: window, sayRunning };
}

/** The first address in the text for the window. */
function linkIn(text: string): string {
  const [link] = /http:\S+/u.exec(text) ?? [];
  if (link === undefined) {
    throw new Error("The text for the window has no link.");
  }
  return link;
}

async function aboutLog({ app, actions }: PreparedApp): Promise<LogOptions> {
  const { release, warning } = await releaseOf(app.folder, app.mode.mode);
  report([], warning === undefined ? [] : [warning]);
  const names = {
    action: new Set(actions.catalog.map(({ name }) => name)),
    job: new Set<string>(),
    plugin: new Set(app.plugins.map(({ key }) => key)),
  };
  return { release, names };
}

function settingsOf({ core }: LoadedApp): ServerSettings {
  const publicUrl = core.get<string | undefined>("publicUrl");
  const workspaceHost = core.get<string | undefined>("workspaceHost");
  return {
    ...{ host: core.get<string>("host"), port: core.get<number>("port"), workspaces: "one", allowOrigins: [] },
    ...{ workspaceHeader: core.get<boolean>("workspaceHeader"), bodyLimit: core.get<number>("bodyLimit") },
    ...{ signUp: core.get<boolean>("signUp"), proxies: core.get<readonly string[]>("proxies") },
    ...(publicUrl !== undefined && { publicUrl }),
    ...(workspaceHost !== undefined && { workspaceHost }),
  };
}

/** The text of an error may hold anything, so only its code and its places are shown. The rest is for the log. */
function reportError(what: string, { code, at }: ShownError): void {
  const message = `${what} had an error that nobody caught${code === undefined ? "" : `: ${code}`}.`;
  const where = typeof at === "string" ? [] : [...at];
  write(2, inWords({ code: "system.unexpected", message, where, fix: "look at these places. The app goes on." }));
}
const reportAction = ({ action, error }: AppReport) => reportError(`The action ${safeText(action)}`, error);

function reporter(app: LoadedApp, log: Log | undefined): (entry: HttpReport) => void {
  const show = errorShower(app);
  return (entry) => {
    if (entry.event === "system.unexpected") {
      reportError("edge" in entry ? `The plugin ${safeText(entry.edge)}` : "The server", show(entry.error));
    } else if (entry.event === "server.unknown_proxy") {
      log?.add(entry.event);
    }
  };
}
