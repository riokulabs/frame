// Lets an app answer over HTTP (RFC 36 rules 1 to 3, RFC 31 rules 11 to 14, RFC 47 rules 1, 2, 4 and 9).
import type { Asker } from "@unpublished/access";
import type { LoadedApp } from "@unpublished/contracts";
import { knownCallers } from "@unpublished/control-plane";
import { isInForm, readSecret } from "@unpublished/data";
import { changesSince, refusedOfNow, SpentTime, strangers } from "@unpublished/database";
import { type HttpServer, makeServer, type ServerOptions, type ServerSettings } from "@unpublished/http";
import type { Worker, WorkerOptions } from "@unpublished/jobs";
import { routeKind } from "@unpublished/routes";
import { makeLiveUpdates } from "../live/live.ts";
import { errorShower, namesInModel, type ShownError } from "../observe/observe.ts";
import { type OpenOptions, type RunningServices, type ServicesOptions, servicesOf } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { signingInOf } from "./accounts.ts";
import { addToAnswers } from "./added-answers.ts";
import { edgesOf } from "./edge-context.ts";
import { countRequests } from "./in-progress.ts";
import { loggedCaller } from "./logged-caller.ts";
import { lookAtAll, togetherNow } from "./look.ts";
import type { AppNumbers } from "./numbers.ts";
import type { ServedDatabase } from "./open.ts";
import { asStranger, type Entrance, enterQueue, heardOfCaller } from "./queues.ts";
import type { FailedCode, KnownCause, Reporter } from "./reporter.ts";
import {
  aboutRequest,
  inRequest,
  momentForLog,
  type NotAwaited,
  namesIfUntold,
  noteTold,
  outsideRequests,
  requestNumber,
} from "./request-context.ts";
import { labelsOfRequest } from "./request-numbers.ts";
import { beginInLine, beginStream, closeWith, type RunsOn, refusedPlace } from "./request-place.ts";
import { findRouteIn, type RouteFailure, refusalIn } from "./routes.ts";
import { type JobReporter, jobRunnerOf, workerOf } from "./run-job.ts";
import { SlowRequests } from "./slow-requests.ts";
import type { AppTraces, TracedRequest } from "./traces.ts";

/** Not a copy of all its parts: some are made only when somebody reads them. */
const withTime = ({ closed, over, onWhole }: RequestOfServer, time: SpentTime) => ({ closed, over, onWhole, time });
type RequestOfServer = Parameters<NonNullable<ServerOptions<Asker>["around"]>>[0];
export type WhoAsks = ServerOptions<Asker>["whoAsks"];
/** Of everybody without the cookie of a sign-in: whoever comes with a token (RFC 39 rule 6). */
export const byToken =
  (open: Pick<ServedDatabase, "tokens" | "tokenKeys"> | undefined, entrance: Entrance): WhoAsks =>
  async ({ bearer }) => {
    // A text that is no token waits for nothing.
    if (open === undefined || bearer === undefined || !isInForm(bearer)) {
      return { kind: "nobody", code: "auth.required" };
    }
    // An invented one waits in no queue, and nothing is remembered of it.
    await open.tokenKeys.ready();
    const by = open.tokenKeys.counting;
    const secret = readSecret(bearer, by);
    const workspaceId = secret?.workspaceId;
    if (workspaceId !== undefined && !(await enterQueue(entrance, { secret: bearer, workspaceId, seal: "token" }))) {
      return { kind: "nobody", code: "system.busy" };
    }
    const together = togetherNow();
    const asked = together
      ? together.ask("token", bearer, open.tokens.whoAskEach)
      : open.tokens.whoAsks(bearer, { secret, by });
    const answer = await asked.catch((error: unknown) => {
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

const requestsAtOnce = "core.requestsAtOnce";
/** No place among those in progress, or no connection to the database. */
export function whyRefused() {
  const refusal = refusedPlace();
  return refusal === undefined
    ? refusedOfNow()
    : { isShort: false, takesTooMuch: refusal === "share", limit: requestsAtOnce };
}

const minuteMs = 60_000;
function onceIn<Given>(ms: number, tell: (given: Given) => void): (given: Given) => void {
  let toldAt: number | undefined;
  return (given) => {
    const now = performance.now();
    if (toldAt === undefined || now - toldAt >= ms) {
      toldAt = now;
      tell(given);
    }
  };
}
/** Each request could say it again. */
function onceAMinute(tell: (whose: RunsOn) => void): (whose: RunsOn) => void {
  const told = new Map<string, number>();
  return (whose) => {
    const name = `${whose.route ?? ""} ${whose.plugin ?? ""}`;
    const now = performance.now();
    if (now - (told.get(name) ?? -minuteMs) >= minuteMs) {
      told.set(name, now);
      tell(whose);
    }
  };
}

export interface AppServer {
  /** It does not listen yet. */
  readonly server: HttpServer;
  /** Ends what goes on beside the requests. */
  readonly end: () => void;
  /** Nobody hears of changes any more. Before the database is closed. */
  readonly stopLive: () => Promise<void>;
  /** Closes what the app made once, after everything that could use it. */
  readonly closeServices: RunningServices["close"];
  /** Runs jobs once it is started. Absent for an app without a database. */
  readonly worker?: Worker;
  /** Runs one job that somebody else took, such as the test of an app. Absent without a database. */
  readonly runJob?: WorkerOptions["run"];
}

/** What a server says while it answers. */
export type ServerReporter = Pick<
  Reporter,
  | "appLogged"
  | "endedRequest"
  | "failure"
  | "refused"
  | "lookFailed"
  | "mail"
  | "notAwaited"
  | "requestsBrokenOff"
  | "slowRequest"
  | "moreSlowRequests"
  | "runsOn"
  | "unknownProxy"
  | "unknownSender"
  | "unreadable"
  | "warnings"
>;
/** For whoever is no running app. `runApp` and `createApp` give nothing of it, and no setting leads here. */
export interface ServeOptions {
  /** Is given how a running app finds out who asks. */
  readonly whoAsks?: (others: WhoAsks) => WhoAsks;
  /** Absent: they are made here. Whoever gives them closes them. */
  readonly services?: RunningServices;
  readonly newIds?: NonNullable<OpenOptions["newIds"]>;
  readonly countedAt?: () => number;
  /** By which clock jobs are due, in the test of an app. Absent: by that of the database. */
  readonly jobsNow?: () => Date;
  /** Absent: as the settings of the app say. */
  readonly inDevelopment?: boolean;
  readonly link?: ServerOptions<unknown>["link"];
  readonly onClosed?: ServerOptions<unknown>["onClosed"];
  /** What the app counts. Absent: nobody has set an address for it. */
  readonly numbers?: AppNumbers;
  /** The parts of its requests and jobs. Absent: nobody has set an address for them. */
  readonly traces?: AppTraces;
  /** Who hears of jobs. Absent: the app runs none. */
  readonly jobs?: JobReporter;
}

export function serve(
  prepared: PreparedApp,
  open: ServedDatabase | undefined,
  reporter: ServerReporter,
  {
    whoAsks = (others) => others,
    services: given,
    newIds,
    countedAt,
    jobsNow,
    numbers,
    traces,
    link,
    onClosed,
    jobs,
    ...mode
  }: ServeOptions = {},
): AppServer {
  const { app } = prepared;
  const { inDevelopment = app.mode.mode === "development" } = mode;
  const counts = countRequests(app.core.get<number>("requestsAtOnce"));
  const runsOn = onceAMinute((whose) => reporter.runsOn(whose));
  const entrance = { known: knownCallers(), counts };
  const signingIn = signingInOf(prepared, open, entrance, (mail) => reporter.mail(mail));
  const show = errorShower({ ...app, names: namesInModel(prepared.model) });
  /** With the number that stands in the answer, so that a person who has that finds the place. */
  const failure = (names: FailedCode, error: ShownError, known?: KnownCause, request = requestNumber()) => {
    if (names.event !== "action.hook_skipped") {
      noteTold(); // After a hook that was passed over, the request can still fail for another reason.
    }
    reporter.failure({ ...names, ...(request !== undefined && { request }) }, error, known);
  };
  /** At the end of its answer: the code of one that was broken off can go on for ever. */
  const tellRefused = ({ number, failure: code }: RequestOfServer) => {
    const names = namesIfUntold();
    if (code !== undefined && names !== undefined) {
      reporter.refused(code, { ...names, request: number });
    }
  };
  const tellEnd = async (of: RequestOfServer) => {
    const began = performance.now();
    await of.closed;
    const ended = of.ended();
    if (ended !== undefined) {
      const { user, asker, ...rest } = ended;
      const { failure: code } = of;
      const milliseconds = Math.round(performance.now() - began);
      const caller = loggedCaller(asker as Asker | undefined, user);
      reporter.endedRequest({ ...rest, ...(code !== undefined && { code }), request: of.number, caller, milliseconds });
    }
  };
  const scheme = app.core.get<string | undefined>("publicUrl")?.startsWith("https:") ? "https" : "http";
  const slow = new SlowRequests(app.core.get<number>("slowMs"), reporter);
  /** It ends with the beginning of the answer. After that, the time is that of whoever reads. */
  const timeOf = (request: RequestOfServer, traced: TracedRequest | undefined): SpentTime => {
    const time = new SpentTime();
    const about = aboutRequest();
    let took = 0;
    let hasEnded = false;
    const end = () => {
      if (!hasEnded) {
        hasEnded = true;
        traced?.stop();
        const spent = time.end();
        took = time.tookMs;
        slow.ended(spent, () => {
          const { route = "none", ...whose } = about();
          return { ...whose, route };
        });
      }
    };
    request.onBody(() => time.pause());
    request.onAnswer(end);
    request.onLeft(end);
    void request.closed.then(() => {
      end();
      const ended = (numbers || traced) && request.ended();
      if (ended !== undefined) {
        const labels = labelsOfRequest(ended, scheme);
        numbers?.request(labels, took, request.failure);
        traced?.end(labels, took, about().workspace);
      }
    });
    return time;
  };
  const failed = (singleton: string, error: ShownError) => failure({ singleton }, error);
  const logged: ServicesOptions["logged"] = (entry, { leftOut, ...whose }) =>
    reporter.appLogged(entry, { ...momentForLog(), ...whose }, leftOut);
  const services =
    given ??
    servicesOf(prepared, {
      ...{ outsideRequests, failed, logged },
      measured: numbers && ((...told) => numbers.measure(...told)),
    });
  const { ways, runner, reading } = edgesOf(
    prepared,
    open,
    services,
    ({ action, hook, code: event, error, known }) => {
      const names = { action, ...(event && { event }), ...(hook !== undefined && !app.holdsSecret(hook) && { hook }) };
      failure(names, error, known);
    },
    runsOn,
    { newIds, numbers, traces, onJobDue: () => worker?.look(), ...(jobsNow && { jobsNow }) },
  );
  const notAwaited = ({ error, ...entry }: NotAwaited) =>
    reporter.notAwaited({ ...entry, error: show(error), refusal: refusalIn(error) });
  const settings = settingsOf(app, open?.workspaces ?? "one");
  const runJob =
    open && runner && jobRunnerOf(prepared, open, { runner, services, notAwaited, links: settings, traces });
  // Also without a job: this release may have dropped the work at fixed times of the one before.
  const worker = open && runJob && jobs && workerOf(prepared, open, runJob, { show, reporter: jobs, numbers });
  const report = ({ route, rule, error, known }: RouteFailure) =>
    failure({ route, ...(rule !== undefined && { rule }) }, error, known);
  /** While it goes on, once a minute. */
  const tellLook = onceIn(minuteMs, (error: ShownError) => reporter.lookFailed(error));
  const live =
    open &&
    makeLiveUpdates({
      ask: (asked, signal) => changesSince(open.database, asked, signal),
      clock: open.clock,
      outside: outsideRequests,
      look: (of) => lookAtAll(of, notAwaited),
      onFailure: (error) => tellLook(show(error)),
    });
  const server = makeServer<Asker>({
    core: settings,
    ...{ inDevelopment, link },
    ...(inDevelopment && { onUnreadable: (entry) => reporter.unreadable(entry) }),
    onClosed() {
      live?.end(); // Otherwise the pages that are open would hold up the stop.
      onClosed?.();
    },
    signInCookies: [],
    whoAsks: whoAsks(byToken(open, entrance)),
    whyRefused,
    // Whoever invents names waits with the strangers from then on.
    noneMeant: () => heardOfCaller("not here"),
    // After a jump of the clock, nothing is decided or saved before the database has said what time it is.
    mayBegin: () => open?.clock.isRight !== false && beginInLine(counts, strangers),
    mayStream: beginStream,
    report(entry) {
      if (entry.event === "system.unexpected") {
        failure("edge" in entry ? { plugin: entry.edge } : {}, show(entry.error), undefined, entry.request);
      } else if (entry.event === "server.unknown_proxy") {
        reporter.unknownProxy();
      } else if (entry.event === "server.sender_unknown") {
        reporter.unknownSender();
      } else if (entry.event === "server.broken_off") {
        reporter.requestsBrokenOff(entry);
      }
    },
    around: (request, run) =>
      inRequest(request, notAwaited, () => {
        closeWith(request.closed);
        void request.closed.then(() => tellRefused(request));
        if (inDevelopment) {
          void tellEnd(request);
        }
        const traced = traces?.request(request);
        const time = timeOf(request, traced);
        const ready = open?.clock.ready();
        const answer = () => asStranger(run, withTime(request, time));
        const inTrace = () => (traced === undefined ? answer() : traced.inside(answer));
        // Without an answer, `mayBegin` refuses it.
        return ready === undefined ? inTrace() : ready.catch(() => {}).then(inTrace);
      }),
    ...ways,
    findRoute: findRouteIn(prepared, open, {
      ...{ show, runner, services, report, live },
      ...{ runsOn, countedAt },

      warn: (warning) => inDevelopment && reporter.warnings([warning]),
    }),
    isTaken: (method, path) => prepared.entries.of(routeKind).changed.isTaken(method, path),
    ...(reading && { addTo: addToAnswers(prepared, { services, reading, show, report, runsOn }) }),
    ...(signingIn && { signingIn }),
  });
  return {
    server,
    end() {
      signingIn?.end();
      slow.end();
    },
    stopLive: async () => live?.stop(),
    closeServices: services.close,
    ...(runJob && { runJob }),
    ...(worker && { worker }),
  };
}

function settingsOf({ core }: LoadedApp, workspaces: ServerSettings["workspaces"]): ServerSettings {
  const publicUrl = core.get<string | undefined>("publicUrl");
  const workspaceHost = core.get<string | undefined>("workspaceHost");
  return {
    ...{ host: core.get<string>("host"), port: core.get<number>("port"), workspaces },
    allowOrigins: core.get<readonly string[]>("allowOrigins"),
    ...{ workspaceHeader: core.get<boolean>("workspaceHeader"), bodyLimit: core.get<number>("bodyLimit") },
    ...{ signUp: core.get<boolean>("signUp"), proxies: core.get<readonly string[]>("proxies") },
    ...(publicUrl !== undefined && { publicUrl }),
    ...(workspaceHost !== undefined && { workspaceHost }),
  };
}
