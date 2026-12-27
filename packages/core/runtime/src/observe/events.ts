// What the framework writes into the log (RFC 30 rules 9, 10, 14, 16 and 21) and tells the window (RFC 54 rule 15). An
// event that is not here does not compile.

import { nightReasons } from "@unpublished/database";

/** There is none for text, because a text can hold what a customer typed. A list has the words that are allowed. */
export type ValueType = "integer" | "number" | "boolean" | "id" | readonly string[];
/**
 * Only the framework has these. `version` and `server_code` have a form that leaves no room for a sentence, and a `name` is
 * one that was fixed when the app started. A `text_in_code` is written out in the code of the app.
 */
type OwnType = ValueType | "version" | "server_code" | "name" | "text_in_code";

export interface LogEvent {
  readonly level: "error" | "warn" | "info";
  readonly values?: Readonly<Record<string, OwnType>>;
}

export const events = {
  /** What has started, once the app is running. Each once, in this order. A version that is missing or odd is `none`. */
  "start.app": {
    level: "info",
    values: { app: "name", version: "version", framework: "version", mode: ["development", "production"] },
  },
  /** `targetLeftOut` is there in development, and always true: whose database it is stands in no event. */
  "start.database": {
    level: "info",
    values: { engine: ["postgres", "mariadb"], version: "version", targetLeftOut: "boolean" },
  },
  "start.plugin": { level: "info", values: { version: "version" } },
  "start.sign_up_off": { level: "info", values: { setting: ["core.signUp"] } },
  /** `on` is the action that no plugin brings. Absent if the whole plugin of the hook is missing. */
  "start.hook_rests": { level: "info", values: { hook: "name", on: "name" } },
  /** The app answers requests, so long after its process began. */
  "app.running": { level: "info", values: { milliseconds: "integer" } },
  /** All of several processes answer requests. */
  "processes.running": { level: "info", values: { count: "integer" } },
  /** Somebody asked the running app to stop, while so many requests still ran. */
  "stop.begun": { level: "info", values: { requests: "integer" } },
  /** The last entry of an app that was running or waiting. */
  "stop.done": { level: "info" },
  /** Why the app does not start, or what it left undone at its end. The code is in `error`, and the text on standard error. */
  "run.problem": { level: "error" },
  /** An optional before hook failed and was passed over. */
  "action.hook_skipped": { level: "warn" },
  /** The output had a field that is not stated. */
  "action.output_cut": { level: "warn" },
  /** Code used its `ctx` after it had ended. */
  "action.context_ended": { level: "warn" },
  /** `seconds` is how long ago the first of them was dropped. */
  "log.missing": { level: "warn", values: { dropped: "integer", seconds: "number" } },
  /** The app listens, in production. An entry holds no text, so it names no host and no address (RFC 47 rule 2). */
  "server.listening": { level: "info", values: { port: "integer" } },
  /**
   * In production, something is open that is closed by default. At each start, also if the operator wants it. `role` is what
   * whoever signs in gets, and `count` how many addresses `allowOrigins` has.
   */
  "security.allowed": { level: "info", values: { setting: ["signUp", "allowOrigins"], count: "integer" } },
  /**
   * A request came through a proxy that `core.proxies` does not have, so the app takes everybody behind it for one
   * sender. Once for each start, and it does not say from which address (RFC 47 rule 9).
   */
  "server.unknown_proxy": { level: "warn" },
  /**
   * A program handed in a request without the address of its sender, where each sender is counted. Such a request fails.
   * Once for each start.
   */
  "server.sender_unknown": { level: "error" },
  /** The code of an action threw what is no refusal. */
  "action.failed": { level: "error" },
  /** A job did not succeed, and is tried again. `id` is that of the job. The code is in `error`. */
  "job.failed_try": { level: "warn", values: { id: "id", try: "integer" } },
  /** A job has failed for good. */
  "job.failed": { level: "error", values: { id: "id", try: "integer" } },
  /**
   * So many requests took more than their time, or still ran when the time of a stop was over. `actions` of the entry says how many
   * of them had begun which action, so it may have saved something.
   */
  "server.broken_off": { level: "warn", values: { requests: "integer" } },
  /** So many jobs of this name still ran when the time of a stop was over. They run again in another process. */
  "job.broken_off": { level: "warn", values: { jobs: "integer" } },
  /** A job waits whose name this release does not have. Once for each name, which is no name that the log knows. */
  "job.unknown": { level: "warn" },
  /** The database does not answer the worker, which tries again. Once for each outage. The code is in `error`. */
  "job.not_taken": { level: "warn" },
  /** Nobody caught an error, in the server or in the code of a plugin that answers requests. */
  "system.unexpected": { level: "error" },
  /** Something that does not keep the app from running. The code is in `error`. */
  "run.warning": { level: "warn" },
  /**
   * The code of a route or a plugin still runs 30 seconds after the end of its answer. From now on it does not count among
   * the requests in progress any more, so the app takes more than `core.requestsAtOnce` says.
   */
  "request.runs_on": { level: "warn" },
  /**
   * It took `core.slowMs` or longer until the beginning of its answer. `waited`, `database`, `measured` and `rest` are the parts of
   * `ms`. For so long as `busy` the process was computing, for this request or for others. `questions` is how often it asked
   * `data`. `longest` is the name of the `measure` with the largest part of `measured`. `route` is what stands in the code, or `none`.
   */
  "request.slow": {
    level: "warn",
    values: {
      ...{ ms: "integer", route: "name", waited: "integer", database: "integer" },
      ...{ questions: "integer", measured: "integer", rest: "integer", busy: "integer", longest: "text_in_code" },
    },
  },
  /** So many more were slow in the same second. */
  "request.slow_more": { level: "warn", values: { count: "integer" } },
  /**
   * The app cannot use its database yet, and tries again. `seconds` counts from the first try, and `serverCode` is that of the
   * server, such as `28P01` for a wrong password. The code is in `error`.
   */
  "database.waiting": { level: "warn", values: { serverCode: "server_code", seconds: "integer" } },
  /** The app could not write that it is still running, and tries again. Once for each outage. The code is in `error`. */
  "database.sign_failed": { level: "warn" },
  /**
   * No more months of the history could be made, for 3 days or with less than 3 ahead. Once a day. `months` is how many
   * there are, if that is known. The code is in `error`.
   */
  "database.few_months": { level: "warn", values: { months: "integer", reason: nightReasons } },
  /** Old repeat keys could not be deleted for 3 days. Once a day. The code is in `error`. */
  "database.old_keys_kept": { level: "warn", values: { reason: nightReasons } },
  /** What was deleted more than 30 days ago could not be removed for good, for 3 days. Once a day. The code is in `error`. */
  "database.old_trash_kept": { level: "warn", values: { reason: nightReasons } },
  /** A month of the history that is too old could not be emptied for 3 days. Once a day. The code is in `error`. */
  "database.old_months_kept": { level: "warn", values: { reason: nightReasons } },
  /**
   * So many months of the history are too old and still there, because one of each table goes in a night. Each night. The first
   * and the last of them are numbers such as 202612.
   */
  "database.old_months_waiting": { level: "warn", values: { months: "integer", first: "integer", last: "integer" } },
  /**
   * At the start or after a jump of the clock, the database took more than half a second to say what time it is. So the
   * times of this server can be wrong by half of `duration_ms`.
   */
  "database.slow_clock": { level: "warn", values: { duration_ms: "integer" } },
  /**
   * All running processes of the app together may open more connections than the database allows, so some would get none.
   * Once, and again when it has become worse.
   */
  "database.many_connections": { level: "warn", values: { connections: "integer", allowed: "integer" } },
  /**
   * The database did not keep a name that the app had given a statement, as behind PgBouncer if it keeps none. Nothing failed.
   * Until the app starts again, the database reads each statement anew, which is a little slower. Once.
   */
  "database.names_off": { level: "warn" },
  /** What the app measures did not arrive at the tool of whoever runs it. Once, until it arrives again. No request notices. */
  "numbers.not_sent": { level: "warn" },
  /** It arrives again, after so many sendings that did not. Nothing is missing but the moments between. */
  "numbers.sent_again": { level: "info", values: { failed: "integer" } },
  /**
   * Traces did not arrive at the tool of whoever runs it, or there were too many at once. Once, until all arrive again. No request
   * notices.
   */
  "traces.not_sent": { level: "warn" },
  /** All arrive again. `dropped` traces are missing. */
  "traces.sent_again": { level: "info", values: { dropped: "integer" } },
  /**
   * The app could not read the keys for tokens, although its database takes its signs of life. A key that was ended meanwhile
   * goes on here for up to a minute. Once for each time that this lasts. The code is in `error`.
   */
  "database.keys_not_read": { level: "warn" },
  /** A key for tokens in the table `sys_token_key` is no key any more, so each token with its seal is refused. Once. */
  "database.damaged_token_key": { level: "error", values: { key: "id" } },
  /** The app could not look for changes, so pages that listen hear of none. Once a minute while it lasts. The code is in `error`. */
  "live.look_failed": { level: "warn" },
  /** The database was changed for a newer release, so the app stops. */
  "app.release_too_old": { level: "error" },
  /** Nothing in the database says for which version it is, such as after half a restore, so the app stops. */
  "app.unknown_database": { level: "error" },
  /** The app was switched to many companies while this server was silent, so it stops. */
  "app.list_elsewhere": { level: "error" },
  /** One of several processes ended, and nobody had asked it to. The next one starts in so many seconds. */
  "process.ended": {
    level: "error",
    values: { code: "integer", signal: "server_code", reason: "server_code", againIn: "integer" },
  },
  /** One of several processes said nothing for so long, so it is ended. Code that never ends holds it up. */
  "process.silent": { level: "error", values: { seconds: "integer" } },
  /** Nobody can ask this process for its state, because its socket in `.run` could not be made. */
  "state.no_socket": { level: "warn" },
  /** Somebody recorded what nobody had stated. */
  "log.unknown_event": { level: "warn" },
} as const satisfies Readonly<Record<string, LogEvent>>;

export type EventName = keyof typeof events;

/** In development alone. A text can hold what somebody typed or let somebody in, so no log takes one. */
export interface ToldEvent {
  readonly level: LogEvent["level"];
  readonly values?: Readonly<Record<string, OwnType | "text" | "texts">>;
}

export const windowEvents = {
  /** Something that is off unless the app allows it. */
  "security.allowed": { level: "info", values: { setting: ["core.signUp"] } },
  /** Whoever has `link` gets in. */
  "window.link": { level: "info", values: { link: "text" } },
  /**
   * One request. `brokenOff`: the connection was closed before the whole answer was sent, or the app gave none in time.
   * `unreadable` has only its status. `request` of the entry is its number, and `caller` who asked. Nothing in it was
   * typed by anybody.
   */
  "request.ended": {
    level: "info",
    values: {
      kind: ["route", "action", "record", "list", "plugin", "framework", "no_address", "unreadable"],
      ...{
        name: "text",
        method: "text",
        status: "integer",
        code: "text",
        milliseconds: "integer",
        brokenOff: "boolean",
        stranger: "boolean",
      },
    },
  },
  "app.running": { level: "info", values: { milliseconds: "integer", address: "text" } },
  /** What is wrong with the app, so it does not start, or something was left undone at its end. The code is in `error`. */
  "run.problem": { level: "error", values: { where: "texts", message: "text", fix: "text" } },
  "run.warning": { level: "warn", values: { where: "texts", message: "text", fix: "text" } },
  /**
   * The app cannot use its database yet, and tries again. `seconds` counts from the first try, and `serverCode` is that of the
   * server, never its text. The code is in `error`.
   */
  "database.waiting": {
    level: "warn",
    values: { serverCode: "text", seconds: "integer", where: "texts", message: "text", fix: "text" },
  },
  /** A mail that is not sent in development. Whoever has its text gets in. */
  "window.mail": { level: "info", values: { to: "text", subject: "text", text: "text" } },
  /** One try of a job. `request` is the number of the request that promised it, and `run` that of this try. */
  "job.ended": { level: "info", values: { result: ["done", "again", "failed"], milliseconds: "integer" } },
} as const satisfies Readonly<Record<string, ToldEvent>>;

type TypeOf<Type> = Type extends readonly (infer Word)[]
  ? Word
  : Type extends "integer"
    ? number
    : Type extends "text"
      ? string
      : Type extends "texts"
        ? readonly string[]
        : Type extends "boolean"
          ? boolean
          : never;
/** The values of each event for the window, by their names. */
export type WindowValues = {
  [Name in keyof typeof windowEvents]: {
    [Value in keyof (typeof windowEvents)[Name]["values"]]: TypeOf<(typeof windowEvents)[Name]["values"][Value]>;
  };
};
