// Lets an app answer over HTTP (RFC 36 rules 1 to 3, RFC 31 rules 11 to 14, RFC 47 rules 1, 2, 4 and 9).
import type { Asker } from "@unpublished/access";
import type { LoadedApp } from "@unpublished/contracts";
import { type KnownCallers, knownCallers } from "@unpublished/control-plane";
import { readSecret } from "@unpublished/data";
import { refusedOfNow } from "@unpublished/database";
import { type HttpServer, makeServer, type ServerOptions, type ServerSettings } from "@unpublished/http";
import { routeKind } from "@unpublished/routes";
import { errorShower, type ShownError } from "../observe/observe.ts";
import { type RunningServices, servicesOf } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { signingInOf } from "./accounts.ts";
import { addToAnswers } from "./added-answers.ts";
import { edgesOf } from "./edge-context.ts";
import type { OpenedDatabase } from "./open.ts";
import { asStranger, enterQueue, heardOfCaller } from "./queues.ts";
import type { Reporter } from "./reporter.ts";
import { inRequest, outsideRequests } from "./request-context.ts";
import { findRouteIn, type RouteFailure, refusalIn } from "./routes.ts";

export type WhoAsks = ServerOptions<Asker>["whoAsks"];
/** Of everybody without the cookie of a sign-in: whoever comes with a token (RFC 39 rule 6). */
export const byToken =
  (open: Pick<OpenedDatabase, "tokens" | "tokenKey"> | undefined, known: KnownCallers): WhoAsks =>
  async ({ bearer }) => {
    if (open === undefined || bearer === undefined) {
      return { kind: "nobody", code: "auth.required" };
    }
    // An invented one waits in no queue, and nothing is remembered of it.
    const workspaceId = readSecret(bearer, open.tokenKey)?.workspaceId;
    if (workspaceId !== undefined && !(await enterQueue(known, { secret: bearer, workspaceId, seal: "token" }))) {
      return { kind: "nobody", code: "system.busy" };
    }
    const answer = await open.tokens.whoAsks(bearer).catch((error: unknown) => {
      heardOfCaller(undefined);
      throw error;
    });
    if ("code" in answer) {
      heardOfCaller(answer.code === "system.busy" ? undefined : "ended");
      return { kind: "nobody", code: answer.code };
    }
    heardOfCaller("counts");
    return answer;
  };

export interface AppServer {
  /** It does not listen yet. */
  readonly server: HttpServer;
  /** Ends what goes on beside the requests. */
  readonly end: () => void;
  /** Closes what the app made once, after everything that could use it. */
  readonly closeServices: RunningServices["close"];
}

export function serve(
  prepared: PreparedApp,
  open: OpenedDatabase | undefined,
  reporter: Reporter,
  whoAsks?: WhoAsks,
): AppServer {
  const { app } = prepared;
  const known = knownCallers();
  const signingIn = signingInOf(prepared, open, known, (mail) => reporter.mail(mail));
  const show = errorShower(app);
  const failed = (singleton: string, error: ShownError) => reporter.failure({ singleton }, error);
  const services = servicesOf(prepared, { outsideRequests, failed });
  const { ways, runner, reading } = edgesOf(prepared, open, services, ({ action, error }) =>
    reporter.failure({ action }, error),
  );
  const report = ({ route, rule, error, known }: RouteFailure) =>
    reporter.failure({ route, ...(rule !== undefined && { rule }) }, error, known);
  const server = makeServer<Asker>({
    core: settingsOf(app),
    inDevelopment: app.mode.mode === "development",
    signInCookies: [],
    whoAsks: whoAsks ?? byToken(open, known),
    whyRefused: refusedOfNow,
    report(entry) {
      if (entry.event === "system.unexpected") {
        reporter.failure("edge" in entry ? { plugin: entry.edge } : {}, show(entry.error));
      } else if (entry.event === "server.unknown_proxy") {
        reporter.unknownProxy();
      } else if (entry.event === "server.sender_unknown") {
        reporter.unknownSender();
      }
    },
    around: (request, run) =>
      inRequest(
        request,
        ({ error, ...entry }) => reporter.notAwaited({ ...entry, error: show(error), refusal: refusalIn(error) }),
        () => asStranger(run),
      ),
    ...ways,
    findRoute: findRouteIn(prepared, open, {
      ...{ show, runner, services, report },
      warn: (warning) => app.mode.mode === "development" && reporter.warnings([warning]),
    }),
    isTaken: (method, path) => prepared.entries.of(routeKind).changed.isTaken(method, path),
    ...(reading && { addTo: addToAnswers(prepared, { services, reading, show, report }) }),
    ...(signingIn && { signingIn }),
  });
  return { server, end: () => signingIn?.end(), closeServices: services.close };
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
