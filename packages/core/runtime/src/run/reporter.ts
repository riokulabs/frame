// Who hears what goes wrong in an app, and what it does: the terminal of the command `start`, or the program that opened
// the app inside itself.
import { type LoadedApp, safeText } from "@unpublished/contracts";
import type { ConnectionsFound, Database, MonthsWaiting, NightProblem } from "@unpublished/database";
import type { EndedRequest, HttpServer } from "@unpublished/http";
import { inWords, warningInWords } from "@unpublished/kernel";
import {
  type About,
  type AppEntry,
  type ErrorText,
  failedEvent,
  type Log,
  type LogOptions,
  makeLog,
  makeWindowLog,
  type OnlyForWindow,
  type Output,
  openErrorText,
  otherName,
  type ShownError,
  saidInWords,
  sayStart,
  type WindowLog,
} from "../observe/observe.ts";
import type { AppReport } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { loggedRoute } from "./logged-route.ts";
import type { OpenProblem } from "./open.ts";
import { releaseOf } from "./release.ts";
import {
  type FixOf,
  type LifeProblem,
  mailInWords,
  problemEntry,
  reportInWords,
  restingInWords,
  runningInWords,
  type ShownMail,
  type Warning,
  whyItWaits,
} from "./report.ts";
import type { RunsOn } from "./request-place.ts";
import type { JobReporter } from "./run-job.ts";
import type { SlowRequest, WhoseRequest } from "./slow-requests.ts";
import { addStart, readStart, tellStart } from "./start-events.ts";

type WaitingProblem = Parameters<typeof whyItWaits>[0] & Pick<OpenProblem, "serverCode">;

/** Whose code threw what nobody caught. Without both, it is the server itself. */
export interface FailedCode {
  /** The number of the request, which also stands in its answer. */
  readonly request?: string;
  readonly action?: string;
  /** A before hook of this action. */
  readonly hook?: string;
  readonly plugin?: string;
  readonly job?: string;
  /** The method and the address, as its author wrote them. */
  readonly route?: string;
  /** The address of the rule around this route. It stands in the text alone. */
  readonly rule?: string;
  /** Something that the app makes once, by its name. It stands in the text alone. */
  readonly singleton?: string;
  /** What became of the action, if `actions` has decided it. */
  readonly event?: AppReport["code"];
}

/** `actions`: in how many of these requests each action was begun that may have saved something. */
export interface RequestsBrokenOff {
  readonly requests: number;
  readonly actions: Readonly<Record<string, number>>;
}

/** For the window: a request that is over. */
export interface ToldRequest extends Omit<EndedRequest, "user" | "asker"> {
  readonly request: string;
  /** Such as `member:<ID>`, or `nobody`. */
  readonly caller: string;
  readonly code?: string;
  readonly milliseconds: number;
}

/** The request in which something was written, and whose code wrote it. */
export type LoggedWhere = Omit<About, "values" | "error">;

type AboutSaid = { readonly [Name in "text" | "at" | "values" | "leftOut"]?: AppEntry[Name] | undefined };

/** One line, and below it where an error came from. */
function appEntryInWords(
  { level, text, at, values, leftOut, error }: AppEntry,
  { plugin, request }: LoggedWhere,
  inProduction?: OnlyForWindow,
): string {
  const parts = [
    ...(plugin === undefined ? [level] : [level, plugin]),
    ...saidByApp({ text, at, values, leftOut }, inProduction),
    ...(request === undefined ? [] : [request]),
  ];
  const place =
    error === undefined ? "" : `  ${error.code ?? "an error"} at ${[error.at].flat().map(String).join(", ")}\n`;
  return `${parts.map(safeText).join("  ")}\n${place && `${safeText(place.trimEnd())}\n`}${error === undefined ? "" : saidInWords(error)}`;
}

/** The text and the values, and what production leaves out of them. */
function saidByApp(
  { text, at, values = {}, leftOut = 0 }: AboutSaid,
  inProduction: OnlyForWindow | undefined,
): string[] {
  const notNamed = leftOut - (inProduction?.values.length ?? 0);
  return [
    text ??
      `${inProduction?.text ?? ""} (not in production, because this text is not written out in the code of the app: ${at})`.trimStart(),
    ...Object.entries(values).map(([name, value]) => `${name}=${typeof value === "string" ? value : String(value)}`),
    ...(inProduction?.values ?? []).map(({ name, value }) => `${name}=${value} (not in production)`),
    ...(notNamed > 0 ? [`(${notNamed} left out)`] : []),
  ];
}

/** What the framework itself knows of an error. */
export interface KnownCause {
  /** Follows the name of whose code it is, such as "asked for records". */
  readonly what: string;
  readonly fix: string;
  /** The job that it is about and a field of its input, for the log. */
  readonly job?: string;
  readonly field?: string;
}

export interface NotAwaitedEntry extends FailedCode {
  /** The number of the request. */
  readonly request: string;
  readonly error: ShownError;
  /** What the caller would have heard with `await`, and the log would not. */
  readonly refusal: string | undefined;
}

/** Why a running app stops itself. */
function stopEvent(code: string) {
  if (code === "migration.unknown_version") {
    return "app.unknown_database";
  }
  return code === "workspace.list_elsewhere" ? "app.list_elsewhere" : "app.release_too_old";
}

export interface Reporter extends JobReporter {
  /** Called once, before the first entry of the log. */
  openLog(database?: Database): Promise<void>;
  warnings(warnings: readonly Warning[]): void;
  /** `seconds` counts from the first try. */
  waiting(problem: WaitingProblem, seconds: number): void;
  restingHooks(hooks: PreparedApp["resting"]): void;
  /** Called once for each outage, with the code of its first error. */
  signFailure(code: string): void;
  /** The work of the night fails. Called once a day at most. */
  nightProblem(problem: NightProblem | MonthsWaiting): void;
  /** The database took this long to say what time it is, in milliseconds. */
  slowClock(tookMs: number): void;
  /** All processes together may open more connections than the database allows. */
  manyConnections(found: ConnectionsFound): void;
  /** The database keeps no names of statements, so they go on without. */
  namesOff(): void;
  /** What the app measures did not arrive. Called once, until it does. */
  numbersNotSent(): void;
  /** After so many sendings that failed. */
  numbersSentAgain(failed: number): void;
  /** Traces did not arrive, or there was no room for them. Called once, until all do. */
  tracesNotSent(): void;
  /** So many were dropped meanwhile. */
  tracesSentAgain(dropped: number): void;
  /** The key for tokens with this ID is damaged. */
  damagedKey(id: string): void;
  /** The keys for tokens could not be read. */
  keysFailure(code: string): void;
  /** The app stops now because of it. */
  mustStop(problem: LifeProblem): void;
  /** `known` stands in the text alone. */
  failure(code: FailedCode, error: ShownError, known?: KnownCause): void;
  /** A request was answered with this code, and nothing was thrown. In production alone. */
  refused(code: string, whose: FailedCode): void;
  /** Each request, for the window of a developer. */
  endedRequest(ended: ToldRequest): void;
  /** What the code of the app or of a plugin wrote to its log. */
  appLogged(entry: AppEntry, about: LoggedWhere, leftOut?: OnlyForWindow): void;
  /** Something that is no HTTP came over a connection. `number` is its own. */
  unreadable(entry: { readonly number: string; readonly status: number }): void;
  /** Nobody waited for a promise in a request, and it was rejected. */
  notAwaited(entry: NotAwaitedEntry): void;
  /** The beginning of its answer took long. */
  slowRequest(slow: SlowRequest, whose: WhoseRequest): void;
  moreSlowRequests(count: number): void;
  /** Code that still runs 30 seconds after the end of its answer. */
  runsOn(whose: RunsOn): void;
  /** In development no mail is sent. It lets somebody in, so it stands in no log. */
  mail(mail: ShownMail): void;
  unknownProxy(): void;
  unknownSender(): void;
  /** Requests that got no answer of their own: they took too long, or a stop had no more time for them. */
  requestsBrokenOff(entry: RequestsBrokenOff): void;
  /** Nobody hears of changes while this lasts. */
  lookFailed(error: ShownError): void;
  /** Somebody asked the running app to stop, while so many requests still ran. */
  stopping(requests: number): void;
  listening(server: HttpServer): void;
  running(server: HttpServer): void;
  /** Somebody may ask now. Called for each request that a program hands in. */
  answering(server: HttpServer): void;
  /** Whether the log arrives, for the state of the app. */
  logState(): ReturnType<Log["state"]>;
  /** How many entries of the log did not arrive since the start. */
  lostEntries(): number;
  /** Nobody can ask this process for its state. */
  noStateSocket(): void;
  /** Waits until the log is written. */
  end(): Promise<void>;
}

function codeInWords({ code, fields = [], leftOut }: Omit<ShownError, "at">): string {
  const all = [...fields, ...(leftOut === undefined ? [] : [`${leftOut} not shown`])];
  return code === undefined ? "" : `: ${code}${all.length > 0 ? ` (${all.join(", ")})` : ""}`;
}

/** The text of an error may hold anything, so only its code and its places are shown. */
function failureInWords(names: FailedCode, error: ShownError, known?: KnownCause): string {
  const subject = whoseCode(names);
  const { why, where } = knownOf(error);
  const what = known?.what ?? `had an error that nobody caught${codeInWords(error)}`;
  const outside = why === "" ? "" : `${lookAtServer}. `;
  const places =
    where.length > 0 ? "look at these places" : "look at its code: no line of the app is known for this error";
  const fix = known?.fix ?? `${outside}${places}. The app goes on.`;
  const inRequest = names.request === undefined ? "" : ` It was in the request ${names.request}.`;
  // The action went on without this hook, and nothing failed for whoever asked.
  const isSkipped = names.event === "action.hook_skipped";
  const problem = {
    code: isSkipped ? "action.hook_skipped" : "system.unexpected",
    message: `The ${subject} ${what}${isSkipped ? ", and the action went on without it" : ""}.${why}${inRequest}`,
    where,
    fix,
  };
  return (isSkipped ? warningInWords : inWords)(problem) + (known === undefined ? saidInWords(error) : ""); // What is known says it better.
}

function failureEntry({ event, ...names }: FailedCode, error: ShownError, { job, field }: Partial<KnownCause> = {}) {
  const about = { ...names, ...(job !== undefined && { job }), ...(field !== undefined && { field }), error };
  const name = event ?? (names.action === undefined ? "system.unexpected" : "action.failed");
  return [name, { level: name === "action.hook_skipped" ? "warn" : "error" }, about] as const;
}

/** Such as "route GET /projects of the app", for a sentence. */
export function whoseCode({ action, hook, plugin, job, route, rule, singleton }: FailedCode): string {
  if (job !== undefined) {
    return `job ${safeText(job)}`;
  }
  if (singleton !== undefined) {
    return `singleton ${safeText(singleton)}`;
  }
  const ofPlugin = plugin === undefined ? "server" : `plugin ${safeText(plugin)}`;
  const ofRoute = route === undefined ? ofPlugin : `route ${safeText(route)}`;
  const ofRule = rule === undefined ? ofRoute : `rule around ${safeText(rule)} at the ${ofRoute}`;
  const ofAction = action === undefined ? ofRule : `action ${safeText(action)}`;
  return hook === undefined ? ofAction : `hook ${safeText(hook)} of the ${ofAction}`;
}

function notAwaitedInWords({ request, error, refusal, ...names }: NotAwaitedEntry): string {
  const { code = refusal, at } = error;
  const what = `did not wait for a promise that was rejected${codeInWords({ ...error, ...(code !== undefined && { code }) })}`;
  const problem = {
    code: "app.not_awaited",
    message: `In the request ${request}, the ${whoseCode(names)} ${what}.`,
    where: typeof at === "string" ? [] : at,
    fix: "write await before the call, or wait for several together with Promise.all.",
  };
  return (refusal === undefined ? inWords(problem) : warningInWords(problem)) + saidInWords(error);
}

const addNotAwaited = (log: Log, { refusal, error, ...about }: NotAwaitedEntry): void =>
  refusal === undefined
    ? log.addStated("app.not_awaited", { level: "error" }, { ...about, error })
    : log.addStated("app.not_awaited", { level: "warn" }, { ...about, error: { ...error, code: refusal } });

function signFailureInWords(code: string): string {
  const message = `The app could not write into its database that it is still running: ${code}. It tries again.`;
  const fix = "check that the database runs. Until then the app may not answer, and it goes on by itself.";
  return inWords({ code: "database.sign_failed", message, where: ['settings["core"]'], fix });
}

const nightEvents = {
  months: "database.few_months",
  old_keys: "database.old_keys_kept",
  old_trash: "database.old_trash_kept",
  old_months: "database.old_months_kept",
} as const;
const nightFixes: Readonly<Record<NightProblem["reason"], string>> = {
  held: "look which program holds a table for so long, such as a backup, and let it run at another time or in pieces.",
  not_allowed: 'the account of the app lacks a right. Run "migrate expand": it gives the rights that are missing.',
  other: 'run "migrate expand", and look into the log of the database.',
};
function monthsWaitingInWords({ waiting }: MonthsWaiting): string {
  const names = waiting.map(({ table, month }) => `${month} of ${table}`).join(", ");
  return inWords({
    code: "database.old_months_waiting",
    message: `These months of the history are older than the app keeps it, and still there: ${names}.`,
    where: ['settings["core"]["keepHistory"]', 'settings["core"]["keepValues"]'],
    fix: "do nothing if that is right: one month of each table goes each night. If a setting is wrong, correct it now.",
  });
}
function monthsWaitingEntry({ waiting }: MonthsWaiting) {
  const months = [...new Set(waiting.map(({ month }) => Number(month)))].toSorted((a, b) => a - b);
  return { values: { months: months.length, first: months[0] ?? 0, last: months.at(-1) ?? 0 } };
}
function nightInWords(problem: NightProblem | MonthsWaiting): string {
  return "waiting" in problem ? monthsWaitingInWords(problem) : nightProblemInWords(problem);
}
/** Adds the entry of one night to a log. */
function addNight(log: Pick<Log, "add">, problem: NightProblem | MonthsWaiting): void {
  if ("waiting" in problem) {
    log.add("database.old_months_waiting", monthsWaitingEntry(problem));
  } else {
    log.add(nightEvents[problem.work], nightEntry(problem));
  }
}
function nightProblemInWords({ work, reason, code, months }: NightProblem): string {
  const ahead = months === undefined ? "" : ` It has ${months} months ahead.`;
  const message = {
    months: `No more months could be made for the history of the app: ${code}.${ahead}`,
    old_keys: `Old repeat keys, with the answers saved for them, could not be deleted: ${code}.`,
    old_trash: `What was deleted more than 30 days ago could not be removed from the trash: ${code}.`,
    old_months: `A month of the history that is older than the app keeps it could not be emptied: ${code}.`,
  }[work];
  const fix = `${nightFixes[reason]} The app goes on, and tries again each hour.`;
  return inWords({ code: nightEvents[work], message, where: ['settings["core"]'], fix });
}
const nightEntry = ({ reason, code, months }: NightProblem) => ({
  values: { reason, ...(months !== undefined && { months }) },
  error: { code, at: "not known" as const },
});

const lookFailedInWords = ({ code }: ShownError): string =>
  inWords({
    code: "live.look_failed",
    message: `The app could not look for changes, so pages that listen hear of none: ${code}.`,
    where: ['settings["core"]'],
    fix: "look whether the database runs, and into its log. The app tries again each second.",
  });
function slowClockInWords(tookMs: number): string {
  const message = `The database took ${Math.round(tookMs)} milliseconds to say what time it is. The times that the app saves can be wrong by half of that.`;
  const fix = "look why the database or the network to it is so slow. The app asks again every 15 seconds.";
  return inWords({ code: "database.slow_clock", message, where: ['settings["core"]'], fix });
}
const slowClockEntry = (tookMs: number) => ({ values: { duration_ms: Math.round(tookMs) } });

function manyConnectionsInWords({ together, allowed }: ConnectionsFound): string {
  const message = `All running processes of this app together may open ${together} connections to the database, and it allows ${allowed}.`;
  const fix =
    "give each process fewer with core.databaseConnections, run fewer of them, or let the database allow more.";
  return inWords({
    code: "database.many_connections",
    message,
    where: ['settings["core"]["databaseConnections"]'],
    fix,
  });
}
const manyConnectionsEntry = ({ together, allowed }: ConnectionsFound) => ({
  values: { connections: together, allowed },
});

function namesOffInWords(): string {
  const message =
    "The database did not keep a prepared statement, as behind PgBouncer if it keeps none, or if MariaDB has too many. " +
    "The app goes on without.";
  const fix =
    "set max_prepared_statements of PgBouncer to 100 or more, or max_prepared_stmt_count of MariaDB to 100 for each " +
    "connection that it allows. Then start the app again. Without it all works too, only a little slower.";
  return inWords({ code: "database.names_off", message, where: ['settings["core"]'], fix });
}

function tracesNotSentInWords(): string {
  const message =
    "Traces did not arrive at the address that is set for them, or there were too many at once. The app goes on, and tries again every 5 seconds.";
  const fix =
    "look whether the tool runs, and whether the address in OTEL_EXPORTER_OTLP_ENDPOINT and the key for it are right. If there are too many, set a smaller share in OTEL_TRACES_SAMPLER_ARG.";
  return warningInWords({ code: "traces.not_sent", message, where: [], fix });
}
const tracesSentAgainInWords = (dropped: number): string =>
  `All traces arrive again. ${dropped} ${dropped === 1 ? "is" : "are"} missing.\n`;

function notSentInWords(): string {
  const message =
    "What the app measures did not arrive at the address that is set for it. The app goes on, and tries again each minute.";
  const fix =
    "look whether the tool runs, and whether the address in OTEL_EXPORTER_OTLP_ENDPOINT and the key for it are right.";
  return warningInWords({ code: "numbers.not_sent", message, where: [], fix });
}
const sentAgainInWords = (failed: number): string =>
  `What the app measures arrives again, after ${failed} ${failed === 1 ? "sending" : "sendings"} that did not.\n`;

function damagedKeyInWords(id: string): string {
  const message = `The key ${safeText(id)} in the table sys_token_key is damaged. The app refuses each token that was made with it.`;
  const fix = "put this row back from a backup. The other keys go on.";
  return inWords({ code: "database.damaged_token_key", message, where: [], fix });
}
function keysFailureInWords(code: string): string {
  const message = `The app could not read the keys for tokens in its database: ${code}. It tries again every 15 seconds.`;
  const fix =
    "look in the log of the database for the reason. After a minute, new tokens and unknown keys are refused as busy.";
  return inWords({ code: "database.keys_not_read", message, where: ['settings["core"]'], fix });
}
const damagedKeyEntry = (key: string) => ({ values: { key } });

const noStateSocketInWords = (): string =>
  warningInWords({
    code: "state.no_socket",
    message:
      'The command "state" cannot ask this process, because its socket in .run could not be made. The app runs all the same.',
    where: [".run"],
    fix: "let the app write to .run in its folder, as a folder of its own and no link. A path of more than 100 bytes is too long.",
  });

function runsOnInWords({ route, plugin }: RunsOn): string {
  const whose = route === undefined ? `the plugin ${plugin}` : `the route ${route}`;
  const message = `Code of ${whose} still runs 30 seconds after the end of its answer.`;
  const fix = "end what it waits for, such as a call to another server, when the signal of the request is aborted.";
  return inWords({ code: "request.runs_on", message, where: [], fix });
}

type FailedJobTry = Parameters<JobReporter["failedTry"]>[0];

const whyNotReached: Readonly<Record<NonNullable<ShownError["unreached"]>, string>> = {
  refused: "nobody listens at its port",
  unknown_name: "its name is not known",
  no_way: "there is no way to it from here",
  no_answer: "it gave no answer in time",
  broken_off: "the connection broke off",
};
const withCauses = (error: ShownError | undefined): readonly ShownError[] =>
  error === undefined ? [] : [error, ...withCauses(error.cause)];

/** Why a server was not reached, as a sentence or nothing, and the places of an error with those of its causes. */
function knownOf(error: ShownError | undefined): { readonly why: string; readonly where: readonly string[] } {
  const all = withCauses(error);
  const [unreached] = all.flatMap((one) => one.unreached ?? []);
  return {
    why: unreached === undefined ? "" : ` A server that it asked was not reached: ${whyNotReached[unreached]}.`,
    where: [...new Set(all.flatMap(({ at }) => (typeof at === "string" ? [] : at)))],
  };
}
const lookAtServer = "see whether that server runs and has this address";

function fixOfTry(name: string, isUnreached: boolean, hasPlaces: boolean): string {
  const outside = isUnreached ? lookAtServer : "look at what the job calls outside of the app";
  const places = hasPlaces
    ? "Look at these places too."
    : `No line of the app is known for this error, so look at the code of the job ${safeText(name)}.`;
  return `${outside}. ${places}`;
}

function failedTryInWords({ name, id, try: count, code, isLast, error, given }: FailedJobTry): string {
  if (given !== undefined) {
    const { entry, leftOut } = given;
    const { where } = knownOf(error);
    const { why } = knownOf(entry.error);
    const said = saidByApp(entry, leftOut).map(safeText).join("  ");
    const message = `The job ${safeText(name)} (${safeText(id)}) gave up in try ${count}, and nobody tries it again.${why} It says: ${said}`;
    const fix = 'repair what it says. Then "jobs retry" with its ID starts it again.';
    return inWords({ code, message, where, fix }) + saidInWords(entry.error);
  }
  if (code === "job.handler_missing") {
    return inWords({
      code,
      message: `The job ${safeText(name)} (${safeText(id)}) has waited too long for a release that has it, and has failed.`,
      where: [],
      fix: "bring the plugin or the release with this job back, and start the work again.",
    });
  }
  const next = isLast ? "It has failed, and nobody tries it again." : "It is tried again later.";
  const { why, where } = knownOf(error);
  const message = `The job ${safeText(name)} (${safeText(id)}) did not succeed in try ${count}: ${code}.${why} ${next}`;
  const problem = { code, message, where, fix: fixOfTry(name, why !== "", where.length > 0) };
  return (isLast ? inWords(problem) : warningInWords(problem)) + saidInWords(error);
}
const failedTryEntry = ({ name, id, try: count, code, error, given }: FailedJobTry) => ({
  job: name,
  values: { id, try: count },
  error: { at: "not known" as const, ...error, code, ...(given?.entry.error && { cause: given.entry.error }) },
});
const unknownJobInWords = (name: string): string =>
  warningInWords({
    code: "job.unknown",
    where: [],
    message: `The job ${safeText(name)} waits in the database, and this release has no job of that name. It waits for one that has.`,
    fix: "nothing, if a newer release runs beside this one. Otherwise bring the job back within 24 hours, or it has failed.",
  });
/** The largest part first, because that is the one to look at. */
function slowInWords(
  { ms, route, waited, database, measured, longest, rest, busy, questions }: SlowRequest,
  { plugin, request }: WhoseRequest,
): string {
  const parts = [
    ...[[database, `ms in the database, for ${questions} ${questions === 1 ? "question" : "questions"}`]],
    ...[
      [waited, "ms waiting for a connection"],
      [measured, `ms in what the code measures, most of it in "${longest}"`],
      [rest, "ms in the rest"],
    ],
  ] as const;
  const whose = route === "none" ? (plugin === undefined ? "no route" : `the plugin ${plugin}`) : `the route ${route}`;
  const all = parts.toSorted(([one], [other]) => Number(other) - Number(one)).filter(([time]) => time !== 0);
  return warningInWords({
    code: "request.slow",
    message: `${whose} took ${ms} ms, in the request ${request}: ${all.map(([time, what]) => `${time} ${what}`).join(", ")}. The process was computing for ${busy} ms of it.`,
    where: [],
    fix: "begin with the largest part. If the process was computing nearly all the time, look for a long calculation, also in another request.",
  });
}
const moreSlowInWords = (count: number): string =>
  warningInWords({
    code: "request.slow_more",
    message: `${count} more requests were slow in the same second.`,
    where: [],
    fix: "look at the ones that are shown.",
  });

/** Not that the app stopped: a request that takes more than 30 seconds is broken off at any time. */
function requestsBrokenOffInWords({ requests, actions }: RequestsBrokenOff): string {
  const begun = Object.entries(actions).map(([name, count]) => `${safeText(name)} (${count})`);
  const saved = begun.length === 0 ? "" : ` Something may have been saved by: ${begun.join(", ")}.`;
  return warningInWords({
    code: "server.broken_off",
    where: [],
    message: `${requests === 1 ? "1 request had" : `${requests} requests had`} no more time and ${requests === 1 ? "was" : "were"} broken off.${saved}`,
    fix: "nothing, if the app was stopping. Otherwise look at what takes so long, and let a job do it.",
  });
}
const jobsBrokenOffInWords = (name: string, count: number): string =>
  warningInWords({
    code: "job.broken_off",
    where: [],
    message: `The app stopped while ${count} of the job ${safeText(name)} still ran. ${count === 1 ? "It was" : "They were"} broken off.`,
    fix: "nothing, if this is rare: another process runs it again. Otherwise make the job shorter, or let it look at job.signal.",
  });
const jobsNotTakenInWords = ({ code = "not known" }: ShownError): string =>
  inWords({
    code: "job.not_taken",
    message: `The app could not ask its database for jobs: ${code}. It tries again every second.`,
    where: ['settings["core"]'],
    fix: "check that the database runs. The jobs stay there until it answers.",
  });

async function logOptionsFor({
  app,
  actions,
  hooks,
  resting,
  jobs,
  entries,
  roles,
  written,
}: PreparedApp): Promise<{ options: LogOptions; warnings: Warning[] }> {
  const { release, warning } = await releaseOf(app.folder, app.mode.mode);
  const routes = new Set(
    entries.entries.flatMap(({ kind, name, file }) => (kind === "route" ? [loggedRoute({ name, file }, app)] : [])),
  );
  const names = {
    action: new Set(actions.catalog.map(({ name }) => name)),
    hook: new Set(hooks.map(({ hook }) => String((hook as { readonly id?: unknown }).id))),
    job: new Set(jobs.keys()),
    field: new Set([...jobs.values()].flatMap(({ input }) => Object.keys(input))),
    role: new Set(roles),
    name: new Set([
      ...[app.config.app, "none", ...routes],
      ...resting.flatMap(({ id, on }) => (on === undefined ? [id] : [id, on])),
    ]),
    plugin: new Set(app.plugins.map(({ key }) => key)),
    route: routes,
    text: { has: (text: string) => text === otherName || written.texts.has(text) },
  };
  return { options: { release, names }, warnings: warning === undefined ? [] : [warning] };
}

/** In production, the text stands on standard error alone. */
export function addCodes(
  log: Log | undefined,
  event: "run.problem" | "run.warning",
  all: readonly { readonly code: string }[],
): void {
  for (const { code } of all) {
    log?.add(event, { error: { code, at: "not known" } });
  }
}

const waitingEntry = ({ code, serverCode }: WaitingProblem, seconds: number) => ({
  error: { code, at: "not known" as const },
  values: { seconds, ...(serverCode !== undefined && { serverCode }) },
});

const isDevelopment = ({ mode }: LoadedApp): boolean => mode.mode === "development";

const portEntry = ({ core }: LoadedApp) => ({ values: { port: core.get<number>("port") } });

/** In production, everybody who reads the log sees what is open, wherever the setting comes from. */
function addAllowed(log: Log, app: LoadedApp): void {
  const { length: pages } = app.core.get<readonly string[]>("allowOrigins");
  if (!isDevelopment(app) && pages > 0) {
    log.add("security.allowed", { values: { setting: "allowOrigins", count: pages } });
  }
  if (!isDevelopment(app) && app.core.get<boolean>("signUp")) {
    const role = app.core.get<string | undefined>("signUpRole");
    log.add("security.allowed", { ...(role !== undefined && { role }), values: { setting: "signUp" } });
  }
}

/** The first address in the text for the window of a developer. */
function linkIn(text: string): string {
  const [link] = /http:\S+/u.exec(text) ?? [];
  if (link === undefined) {
    throw new Error("The text for the window has no link.");
  }
  return link;
}

interface TerminalOptions {
  readonly fixOf?: FixOf | undefined;
  /** The pipe of the window that shows the app. Without it, this process writes to the terminal itself. */
  readonly events?: Output | undefined;
  /** Which process it is, if one start runs several. */
  readonly process?: number | undefined;
}

/** For the command `start`. Problems go to standard error as text. In production, the log goes to standard output. */
export class TerminalReporter implements Reporter {
  readonly #prepared: PreparedApp;
  readonly #options: TerminalOptions;
  readonly #errors = openErrorText();
  #ended: Promise<unknown> | undefined;
  #log: Log | undefined;
  #window: WindowLog | undefined;
  #started: Awaited<ReturnType<typeof readStart>> = [];
  readonly #is = { listening: false, running: false };

  constructor(prepared: PreparedApp, options: TerminalOptions) {
    this.#prepared = prepared;
    this.#options = options;
  }

  /** Call it once, before anything else: an app that still waits is news too. */
  async open(): Promise<this> {
    const { events, process } = this.#options;
    const { options, warnings } = await logOptionsFor(this.#prepared);
    if (!isDevelopment(this.#prepared.app)) {
      this.#log = makeLog({ ...options, process });
    } else if (events !== undefined) {
      this.#window = makeWindowLog({ ...options, output: events });
    }
    this.warnings(warnings);
    return this;
  }

  async openLog(database?: Database): Promise<void> {
    this.#started = await readStart(this.#prepared, database);
    if (this.#log !== undefined) {
      addAllowed(this.#log, this.#prepared.app);
    }
  }

  warnings(warnings: readonly Warning[]): void {
    if ((this.#options.process ?? 1) > 1) {
      return; // They are about the app, so the first of several has said them already.
    }
    if (this.#window === undefined) {
      this.#errors.write(reportInWords([], warnings));
      addCodes(this.#log, "run.warning", warnings);
      return;
    }
    for (const warning of warnings) {
      const { values, about } = problemEntry(warning);
      this.#window.tell("run.warning", values, about);
    }
  }

  waiting(problem: WaitingProblem, seconds: number): void {
    if (this.#window === undefined) {
      this.#errors.write(whyItWaits(problem, this.#options.fixOf));
      this.#log?.add("database.waiting", waitingEntry(problem, seconds));
      return;
    }
    const { serverCode } = problem;
    const { values, about } = problemEntry(problem, this.#options.fixOf);
    this.#window.tell(
      "database.waiting",
      { ...values, seconds, ...(serverCode !== undefined && { serverCode }) },
      about,
    );
  }

  stopping(requests: number): void {
    (this.#window ?? this.#log)?.add("stop.begun", { values: { requests } });
  }

  restingHooks(hooks: PreparedApp["resting"]): void {
    if (this.#window === undefined) {
      this.#errors.write(restingInWords(hooks)); // A window hears of them once the app is running.
    }
  }

  signFailure(code: string): void {
    if (this.#log === undefined) {
      this.#errors.write(signFailureInWords(code));
    } else {
      this.#log.add("database.sign_failed", { error: { code, at: "not known" } });
    }
  }

  manyConnections(found: ConnectionsFound): void {
    if (this.#log === undefined) {
      this.#errors.write(manyConnectionsInWords(found));
    } else {
      this.#log.add("database.many_connections", manyConnectionsEntry(found));
    }
  }

  namesOff(): void {
    if (this.#log === undefined) {
      this.#errors.write(namesOffInWords());
    } else {
      this.#log.add("database.names_off");
    }
  }

  numbersNotSent(): void {
    if (this.#log === undefined) {
      this.#errors.write(notSentInWords());
    } else {
      this.#log.add("numbers.not_sent");
    }
  }

  numbersSentAgain(failed: number): void {
    if (this.#log === undefined) {
      this.#errors.write(sentAgainInWords(failed));
    } else {
      this.#log.add("numbers.sent_again", { values: { failed } });
    }
  }

  tracesNotSent(): void {
    if (this.#log === undefined) {
      this.#errors.write(tracesNotSentInWords());
    } else {
      this.#log.add("traces.not_sent");
    }
  }

  tracesSentAgain(dropped: number): void {
    if (this.#log === undefined) {
      this.#errors.write(tracesSentAgainInWords(dropped));
    } else {
      this.#log.add("traces.sent_again", { values: { dropped } });
    }
  }

  keysFailure(code: string): void {
    if (this.#log === undefined) {
      this.#errors.write(keysFailureInWords(code));
    } else {
      this.#log.add("database.keys_not_read", { error: { code, at: "not known" } });
    }
  }

  damagedKey(id: string): void {
    if (this.#log === undefined) {
      this.#errors.write(damagedKeyInWords(id));
    } else {
      this.#log.add("database.damaged_token_key", damagedKeyEntry(id));
    }
  }

  slowClock(tookMs: number): void {
    if (this.#log === undefined) {
      this.#errors.write(slowClockInWords(tookMs));
    } else {
      this.#log.add("database.slow_clock", slowClockEntry(tookMs));
    }
  }

  nightProblem(problem: NightProblem | MonthsWaiting): void {
    if (this.#log === undefined) {
      this.#errors.write(nightInWords(problem));
    } else {
      addNight(this.#log, problem);
    }
  }

  /** The command writes all problems when the app has stopped. */
  mustStop({ code }: LifeProblem): void {
    this.#log?.add(stopEvent(code));
  }

  appLogged(entry: AppEntry, about: LoggedWhere, leftOut?: OnlyForWindow): void {
    if (this.#log === undefined) {
      this.#errors.write(appEntryInWords(entry, about, leftOut));
    } else {
      this.#log.addOfApp(entry, about);
    }
  }

  failure(code: FailedCode, error: ShownError, known?: KnownCause): void {
    if (this.#log === undefined) {
      this.#errors.write(failureInWords(code, error, known));
    } else {
      this.#log.addStated(...failureEntry(code, error, known));
    }
  }

  lookFailed(error: ShownError): void {
    if (this.#log === undefined) {
      this.#errors.write(lookFailedInWords(error));
    } else {
      this.#log.add("live.look_failed", { error });
    }
  }

  refused(code: string, whose: FailedCode): void {
    const { name, level } = failedEvent(code);
    this.#log?.addStated(name, { level }, whose);
  }

  requestsBrokenOff({ requests, actions }: RequestsBrokenOff): void {
    if (this.#log === undefined) {
      this.#errors.write(requestsBrokenOffInWords({ requests, actions }));
    } else {
      this.#log.add("server.broken_off", { actions, values: { requests } });
    }
  }

  slowRequest(slow: SlowRequest, whose: WhoseRequest): void {
    if (this.#log === undefined) {
      this.#errors.write(slowInWords(slow, whose));
    } else {
      this.#log.add("request.slow", { ...whose, values: slow });
    }
  }

  moreSlowRequests(count: number): void {
    if (this.#log === undefined) {
      this.#errors.write(moreSlowInWords(count));
    } else {
      this.#log.add("request.slow_more", { values: { count } });
    }
  }

  runsOn(whose: RunsOn): void {
    if (this.#log === undefined) {
      this.#errors.write(runsOnInWords(whose));
    } else {
      this.#log.add("request.runs_on", whose);
    }
  }

  failedTry(failed: FailedJobTry): void {
    if (this.#log === undefined) {
      this.#errors.write(failedTryInWords(failed));
    } else {
      this.#log.add(failed.isLast ? "job.failed" : "job.failed_try", failedTryEntry(failed), failed.given?.entry);
    }
  }

  endedRequest(ended: ToldRequest): void {
    const { request, caller, isBrokenOff, isStranger, code, kind, name, method, status, milliseconds } = ended;
    const values = {
      ...(isBrokenOff && { brokenOff: true }),
      ...(isStranger && { stranger: true }),
      ...(code !== undefined && { code: failedEvent(code).name }),
      ...(name !== undefined && { name }),
      ...(method !== undefined && { method }),
      ...(status !== undefined && { status }),
    };
    this.#window?.tell("request.ended", { ...values, kind, milliseconds }, { request, caller });
  }

  unreadable({ number, status }: { readonly number: string; readonly status: number }): void {
    this.#window?.tell("request.ended", { kind: "unreadable", status }, { request: number });
  }

  /** Only the window shows it. In production, nothing does. */
  endedTry({ name, request, run, result, milliseconds }: Parameters<JobReporter["endedTry"]>[0]): void {
    this.#window?.tell("job.ended", { result, milliseconds }, { job: name, request, run });
  }

  unknownJob(name: string): void {
    if (this.#log === undefined) {
      this.#errors.write(unknownJobInWords(name));
    } else {
      this.#log.add("job.unknown");
    }
  }

  jobsBrokenOff(name: string, count: number): void {
    if (this.#log === undefined) {
      this.#errors.write(jobsBrokenOffInWords(name, count));
    } else {
      this.#log.add("job.broken_off", { job: name, values: { jobs: count } });
    }
  }

  jobsNotTaken(error: ShownError): void {
    if (this.#log === undefined) {
      this.#errors.write(jobsNotTakenInWords(error));
    } else {
      this.#log.add("job.not_taken", { error });
    }
  }

  notAwaited(entry: NotAwaitedEntry): void {
    if (this.#log === undefined) {
      this.#errors.write(notAwaitedInWords(entry));
    } else {
      addNotAwaited(this.#log, entry);
    }
  }

  unknownProxy(): void {
    this.#log?.add("server.unknown_proxy");
  }

  /** Every request comes over a connection here, and that has an address. */
  unknownSender(): void {}

  listening(server: HttpServer): void {
    const { window } = server;
    this.#log?.add("server.listening", portEntry(this.#prepared.app));
    if (window !== undefined && this.#window === undefined) {
      this.#errors.write(`${window}\n`); // Whoever has the link gets in, so it is in no log.
    }
    this.#is.listening = true;
    this.#sayRunning(server);
  }

  running(server: HttpServer): void {
    this.#is.running = true;
    this.#sayRunning(server);
  }

  /** Once both are so, whichever comes last. */
  #sayRunning({ window }: HttpServer): void {
    if (!this.#is.listening || !this.#is.running) {
      return;
    }
    const { app } = this.#prepared.app.config;
    const milliseconds = Math.round(performance.now());
    if (window === undefined) {
      if (this.#log !== undefined) {
        addStart(this.#log, this.#started);
        this.#log.add("app.running", { values: { milliseconds } });
      }
      return;
    }
    const link = linkIn(window);
    const start = { milliseconds, address: new URL(link).origin };
    if (this.#window === undefined) {
      sayStart(runningInWords(app, start));
    } else {
      tellStart(this.#window, this.#started);
      this.#window.tell("window.link", { link });
      this.#window.tell("app.running", start);
    }
  }

  answering(): void {}

  /** In development there is no log that somebody could miss. */
  logState(): ReturnType<Log["state"]> {
    return this.#log?.state() ?? { isClosed: false, dropped: 0 };
  }

  lostEntries(): number {
    return this.#log?.lost() ?? 0;
  }

  noStateSocket(): void {
    if (this.#log === undefined) {
      this.#errors.write(noStateSocketInWords());
    } else {
      this.#log.add("state.no_socket");
    }
  }

  mail(mail: ShownMail): void {
    if (this.#window === undefined) {
      this.#errors.write(mailInWords(mail));
    } else {
      this.#window.tell("window.mail", { ...mail });
    }
  }

  async end(): Promise<void> {
    this.#ended ??= Promise.all([this.#log?.end(), this.#window?.end(), this.#errors.end()]);
    await this.#ended;
  }
}

/** Gets each entry of the log as one line of JSON, with its line break. `process.stdout` is one. */
export interface LogTarget {
  /** If it gives a promise, the entry waits until that is settled. */
  write(line: string): unknown;
  /** What waits already, as a stream of Node.js says it. With too much, entries are left out, and the log says how many. */
  readonly writableLength?: number;
}

const isInfo = (line: string) => line.includes('"level":"info"');
const problemsTo = (errors: ErrorText): LogTarget => ({
  write: (line) => (isInfo(line) ? undefined : errors.write(line)),
});

/** A target that throws, at once or later, must not end the program, and nobody would hear of its error. */
function outputTo(target: LogTarget): Output {
  let waiting = 0;
  return {
    get writableLength() {
      return waiting + (target.writableLength ?? 0);
    },
    write(line, done) {
      waiting += line.length;
      const end = () => {
        waiting -= line.length;
        done();
      };
      (async () => target.write(line))().then(end, end);
    },
    on: () => undefined,
  };
}

const senderUnknown = {
  code: "server.sender_unknown",
  message: "The app does not know from which address a request comes, so it cannot count what each sender does.",
  where: ["app.fetch"],
  fix: "hand in the address of the connection: app.fetch(request, { address }). Until then, such requests fail.",
};

/**
 * For a program that opened the app inside itself. Without a target for the log, only warnings and errors are written, to
 * standard error. Nothing goes to standard output.
 */
export class ProgramReporter implements Reporter {
  readonly #app: LoadedApp;
  readonly #log: Log;
  readonly #errors = openErrorText();
  #ended: Promise<unknown> | undefined;
  readonly #hasTarget: boolean;
  /** Whether somebody reads standard error to see what is wrong. */
  readonly #writesText: boolean;
  #hasLink = false;
  #prepared: PreparedApp | undefined;
  #started: Awaited<ReturnType<typeof readStart>> = [];
  /** The program itself may run for hours already. */
  readonly #began = performance.now();
  #wasSeen = false;

  static async for(prepared: PreparedApp, target: LogTarget | undefined): Promise<ProgramReporter> {
    const { options, warnings } = await logOptionsFor(prepared);
    const reporter = new ProgramReporter(prepared.app, options, target);
    reporter.#prepared = prepared;
    reporter.warnings(warnings);
    return reporter;
  }

  constructor(app: LoadedApp, options: LogOptions, target: LogTarget | undefined) {
    this.#app = app;
    this.#log = makeLog({ ...options, output: outputTo(target ?? problemsTo(this.#errors)) });
    this.#hasTarget = target !== undefined;
    this.#writesText = target === undefined || isDevelopment(app);
  }

  async openLog(database?: Database): Promise<void> {
    addAllowed(this.#log, this.#app);
    this.#started = this.#prepared === undefined ? [] : await readStart(this.#prepared, database);
  }

  warnings(warnings: readonly Warning[]): void {
    if (this.#writesText) {
      this.#errors.write(reportInWords([], warnings));
    }
    if (this.#hasTarget) {
      addCodes(this.#log, "run.warning", warnings);
    }
  }

  waiting(problem: WaitingProblem, seconds: number): void {
    if (this.#writesText) {
      this.#errors.write(whyItWaits(problem));
    }
    this.#wasSeen = true;
    if (this.#hasTarget) {
      this.#log.add("database.waiting", waitingEntry(problem, seconds));
    }
  }

  /** The program did not ask, and nothing is wrong. */
  restingHooks(): void {}

  signFailure(code: string): void {
    if (this.#writesText) {
      this.#errors.write(signFailureInWords(code));
    }
    if (this.#hasTarget) {
      this.#log.add("database.sign_failed", { error: { code, at: "not known" } });
    }
  }

  manyConnections(found: ConnectionsFound): void {
    if (this.#writesText) {
      this.#errors.write(manyConnectionsInWords(found));
    }
    if (this.#hasTarget) {
      this.#log.add("database.many_connections", manyConnectionsEntry(found));
    }
  }

  namesOff(): void {
    if (this.#writesText) {
      this.#errors.write(namesOffInWords());
    }
    if (this.#hasTarget) {
      this.#log.add("database.names_off");
    }
  }

  numbersNotSent(): void {
    if (this.#writesText) {
      this.#errors.write(notSentInWords());
    }
    if (this.#hasTarget) {
      this.#log.add("numbers.not_sent");
    }
  }

  numbersSentAgain(failed: number): void {
    if (this.#writesText) {
      this.#errors.write(sentAgainInWords(failed));
    }
    if (this.#hasTarget) {
      this.#log.add("numbers.sent_again", { values: { failed } });
    }
  }

  tracesNotSent(): void {
    if (this.#writesText) {
      this.#errors.write(tracesNotSentInWords());
    }
    if (this.#hasTarget) {
      this.#log.add("traces.not_sent");
    }
  }

  tracesSentAgain(dropped: number): void {
    if (this.#writesText) {
      this.#errors.write(tracesSentAgainInWords(dropped));
    }
    if (this.#hasTarget) {
      this.#log.add("traces.sent_again", { values: { dropped } });
    }
  }

  keysFailure(code: string): void {
    if (this.#writesText) {
      this.#errors.write(keysFailureInWords(code));
    }
    if (this.#hasTarget) {
      this.#log.add("database.keys_not_read", { error: { code, at: "not known" } });
    }
  }

  damagedKey(id: string): void {
    if (this.#writesText) {
      this.#errors.write(damagedKeyInWords(id));
    }
    if (this.#hasTarget) {
      this.#log.add("database.damaged_token_key", damagedKeyEntry(id));
    }
  }

  slowClock(tookMs: number): void {
    if (this.#writesText) {
      this.#errors.write(slowClockInWords(tookMs));
    }
    if (this.#hasTarget) {
      this.#log.add("database.slow_clock", slowClockEntry(tookMs));
    }
  }

  nightProblem(problem: NightProblem | MonthsWaiting): void {
    if (this.#writesText) {
      this.#errors.write(nightInWords(problem));
    }
    if (this.#hasTarget) {
      addNight(this.#log, problem);
    }
  }

  mustStop(problem: LifeProblem): void {
    if (this.#writesText) {
      this.#errors.write(reportInWords([problem]));
    }
    if (this.#hasTarget) {
      this.#log.add(stopEvent(problem.code));
    }
  }

  appLogged(entry: AppEntry, about: LoggedWhere, leftOut?: OnlyForWindow): void {
    if (this.#writesText) {
      this.#errors.write(appEntryInWords(entry, about, leftOut));
    }
    if (this.#hasTarget) {
      this.#log.addOfApp(entry, about);
    }
  }

  failure(code: FailedCode, error: ShownError, known?: KnownCause): void {
    if (this.#writesText) {
      this.#errors.write(failureInWords(code, error, known));
    }
    if (this.#hasTarget) {
      this.#log.addStated(...failureEntry(code, error, known));
    }
  }

  lookFailed(error: ShownError): void {
    if (this.#writesText) {
      this.#errors.write(lookFailedInWords(error));
    }
    if (this.#hasTarget) {
      this.#log.add("live.look_failed", { error });
    }
  }

  refused(code: string, whose: FailedCode): void {
    if (this.#hasTarget && !isDevelopment(this.#app)) {
      const { name, level } = failedEvent(code);
      this.#log.addStated(name, { level }, whose);
    }
  }

  requestsBrokenOff({ requests, actions }: RequestsBrokenOff): void {
    if (this.#writesText) {
      this.#errors.write(requestsBrokenOffInWords({ requests, actions }));
    }
    if (this.#hasTarget) {
      this.#log.add("server.broken_off", { actions, values: { requests } });
    }
  }

  slowRequest(slow: SlowRequest, whose: WhoseRequest): void {
    if (this.#writesText) {
      this.#errors.write(slowInWords(slow, whose));
    }
    if (this.#hasTarget) {
      this.#log.add("request.slow", { ...whose, values: slow });
    }
  }

  moreSlowRequests(count: number): void {
    if (this.#writesText) {
      this.#errors.write(moreSlowInWords(count));
    }
    if (this.#hasTarget) {
      this.#log.add("request.slow_more", { values: { count } });
    }
  }

  runsOn(whose: RunsOn): void {
    if (this.#writesText) {
      this.#errors.write(runsOnInWords(whose));
    }
    if (this.#hasTarget) {
      this.#log.add("request.runs_on", whose);
    }
  }

  failedTry(failed: FailedJobTry): void {
    if (this.#writesText) {
      this.#errors.write(failedTryInWords(failed));
    }
    if (this.#hasTarget) {
      this.#log.add(failed.isLast ? "job.failed" : "job.failed_try", failedTryEntry(failed), failed.given?.entry);
    }
  }

  /** A program that opened the app has no window. */
  endedRequest(): void {}

  unreadable(): void {}

  /** A program that opened the app has no window. */
  endedTry(): void {}

  unknownJob(name: string): void {
    if (this.#writesText) {
      this.#errors.write(unknownJobInWords(name));
    }
    if (this.#hasTarget) {
      this.#log.add("job.unknown");
    }
  }

  jobsBrokenOff(name: string, count: number): void {
    if (this.#writesText) {
      this.#errors.write(jobsBrokenOffInWords(name, count));
    }
    if (this.#hasTarget) {
      this.#log.add("job.broken_off", { job: name, values: { jobs: count } });
    }
  }

  jobsNotTaken(error: ShownError): void {
    if (this.#writesText) {
      this.#errors.write(jobsNotTakenInWords(error));
    }
    if (this.#hasTarget) {
      this.#log.add("job.not_taken", { error });
    }
  }

  notAwaited(entry: NotAwaitedEntry): void {
    if (this.#writesText) {
      this.#errors.write(notAwaitedInWords(entry));
    }
    if (this.#hasTarget) {
      addNotAwaited(this.#log, entry);
    }
  }

  unknownProxy(): void {
    this.#log.add("server.unknown_proxy");
  }

  unknownSender(): void {
    if (this.#writesText) {
      this.#errors.write(inWords(senderUnknown));
    }
    if (this.#hasTarget) {
      this.#log.add("server.sender_unknown");
    }
  }

  listening(server: HttpServer): void {
    this.#log.add("server.listening", portEntry(this.#app));
    this.answering(server);
  }

  answering({ window }: HttpServer): void {
    if (window !== undefined && !this.#hasLink) {
      this.#hasLink = true;
      this.#errors.write(`${window}\n`); // Without the link nobody gets in, and it must be in no log.
    }
  }

  running(): void {
    this.#wasSeen = true;
    if (this.#hasTarget) {
      addStart(this.#log, this.#started);
      this.#log.add("app.running", { values: { milliseconds: Math.round(performance.now() - this.#began) } });
    }
  }

  mail(mail: ShownMail): void {
    this.#errors.write(mailInWords(mail));
  }

  stopping(requests: number): void {
    if (this.#hasTarget) {
      this.#log.add("stop.begun", { values: { requests } });
    }
  }

  logState(): ReturnType<Log["state"]> {
    return this.#log.state();
  }

  lostEntries(): number {
    return this.#log.lost();
  }

  /** No program that opened the app gets a socket. */
  noStateSocket(): void {}

  async end(): Promise<void> {
    if (this.#hasTarget && this.#wasSeen && this.#ended === undefined) {
      this.#log.add("stop.done");
    }
    this.#ended ??= Promise.all([this.#log.end(), this.#errors.end()]);
    await this.#ended;
  }
}
