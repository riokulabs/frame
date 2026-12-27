// Says in words what the app told the window (RFC 54 rules 10 and 43).
import { safeText, type WindowEvent } from "@unpublished/contracts";
import { inWords, waitingInWords, warningInWords } from "@unpublished/kernel";
import { mailInWords, restingInWords, runningInWords } from "@unpublished/runtime";

/** For one of the outputs of the window. */
export interface Said {
  readonly output: 1 | 2;
  readonly text: string;
}

type Values = NonNullable<WindowEvent["values"]>;
const textOf = (value: Values[string] | undefined) => safeText(String(value));

/** What follows the name of the job. */
const endsOfJob: Readonly<Record<string, string>> = {
  done: "is done",
  again: "did not succeed, and is tried again",
  failed: "has failed, and nobody tries it again",
};

/** With the name of the database, if somebody is there to read it. */
type Told = WindowEvent & { readonly target?: string | undefined };
type Say = (values: Values, app: string, event: Told) => string;

/** What was asked for. The name of a route begins with its method, which stands before this already. */
function askedInWords({ kind, name }: Values): string {
  switch (kind) {
    case "route":
      return textOf(name).replace(/^[A-Z]+ (?=\/)/u, "");
    case "record":
      return `${textOf(name)} (one)`;
    case "list":
      return `${textOf(name)} (list)`;
    case "plugin":
      return `plugin ${textOf(name)}`;
    case "no_address":
      return "no such address";
    default:
      return textOf(name);
  }
}

/** One line, in the time of this computer. Its last part is the number that stands in the answer of a failed request. */
const requestInWords: Say = (values, _, { time, caller, request }) => {
  const { method = "unknown method", status = "no answer", code, milliseconds, brokenOff, stranger } = values;
  const clock = new Date(time).toLocaleTimeString("en-GB");
  if (values["kind"] === "unreadable") {
    return `${[clock, "not readable as HTTP", textOf(status), textOf(request)].join("  ")}\n`;
  }
  const parts = [
    clock,
    ...[textOf(method), askedInWords(values), textOf(caller ?? "unknown caller")],
    code === undefined ? textOf(status) : `${textOf(status)} ${textOf(code)}`,
    ...[`${textOf(milliseconds)} ms`, textOf(request)],
    ...(brokenOff === true ? ["broken off"] : []),
    ...(stranger === true ? ["without the link, so it heard only whether the app is ready"] : []),
  ];
  return `${parts.join("  ")}\n`;
};
const problemOf = ({ where, message, fix }: Values, error: WindowEvent["error"]) => ({
  code: error?.code ?? "not known",
  where: Array.isArray(where) ? where.map(String) : [],
  ...{ message: String(message), fix: String(fix) },
});
const engines: Readonly<Record<string, string>> = { postgres: "PostgreSQL", mariadb: "MariaDB" };
const withVersion = (name: string, version: Values[string] | undefined) =>
  version === "none" ? `${name}, without a version` : `${name} ${textOf(version)}`;

const words: Readonly<Record<string, Say>> = {
  "start.app": ({ app, version, framework, mode }) =>
    `${withVersion(textOf(app), version)}, framework ${textOf(framework)}, in ${textOf(mode)}\n`,
  "start.database": ({ engine, version }, _, { target }) =>
    `Database: ${withVersion(engines[String(engine)] ?? textOf(engine), version)}, ${target ?? "its name is left out, because nobody is there to read it"}\n`,
  "start.plugin": ({ version }, _, { plugin }) => `Plugin: ${withVersion(textOf(plugin), version)}\n`,
  "start.sign_up_off": ({ setting }) => `Signing up is off: ${textOf(setting)}\n`,
  "start.hook_rests": ({ hook, on }) =>
    restingInWords([{ id: textOf(hook), ...(on !== undefined && { on: String(on) }) }]),
  "security.allowed": ({ setting }) => `Everybody who reaches this app can sign up: ${textOf(setting)}\n`,
  "app.running": ({ address, milliseconds }, app) =>
    runningInWords(app, { address: String(address), milliseconds: Number(milliseconds) }),
  "window.link": ({ link }) =>
    `This app runs in development. It answers only this computer, and only through this link:\n  ${textOf(link)}\n`,
  "request.ended": requestInWords,
  "run.problem": (values, _, { error }) => inWords(problemOf(values, error)),
  "run.warning": (values, _, { error }) => warningInWords(problemOf(values, error)),
  "database.waiting": (values, _, { error }) => {
    const { seconds } = values;
    const since = Number(seconds) >= 60 ? ` It has waited for ${textOf(seconds)} seconds.` : "";
    const problem = problemOf(values, error);
    return waitingInWords({ ...problem, message: `${problem.message}${since}` });
  },
  "window.mail": ({ to, subject, text }) =>
    mailInWords({ to: String(to), subject: String(subject), text: String(text) }),
  "stop.begun": ({ requests }, app) =>
    `${safeText(app)} stops${requests === 0 ? "" : `, once ${textOf(requests)} ${requests === 1 ? "request has its answer" : "requests have their answers"}`}\n`,
  "stop.done": (_, app) => `${safeText(app)} has stopped\n`,
  "job.ended": ({ result, milliseconds }, _, { job, request }) =>
    `The job ${textOf(job)} ${endsOfJob[String(result)] ?? textOf(result)}. It ran for ${textOf(milliseconds)} ms, for the request ${textOf(request)}.\n`,
  "log.missing": ({ dropped, seconds }) =>
    `Of what the app told this window, ${textOf(dropped)} lines are missing. The first of them came ${textOf(seconds)} seconds ago.\n`,
};

/** `app` is its name, and `target` that of its database, if somebody is there to read it. An event without words of its own is shown by its name. */
export function inWordsOf(told: WindowEvent, app: string, target?: string): Said {
  const { event, values = {} } = told;
  const say = Object.hasOwn(words, event) ? words[event] : undefined;
  return {
    output: event === "app.running" ? 1 : 2,
    text: say?.(values, app, { ...told, target }) ?? `${safeText(event)}\n`,
  };
}
