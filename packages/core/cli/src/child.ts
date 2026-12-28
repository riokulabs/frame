// Runs a command that loads code of an app in a process of its own (RFC 26 rules 14, 15, 23 and 24). What that code
// prints goes nowhere, and what comes over the pipe is believed only if it has the right form.
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { type Json, safeText } from "@unpublished/contracts";
import type { CliAnswer, CliProblem } from "./answer.ts";

/** A plugin, or a file of the app. */
export type Loading = { readonly plugin: string } | { readonly file: string };

/** One line of the pipe. */
export type Message =
  | { readonly loading: Loading }
  /** Those of a step that is done. */
  | { readonly problems: readonly CliProblem[] }
  | { readonly answer: CliAnswer }
  /** Something threw that should not. Nothing of the error is told. */
  | { readonly thrown: true };

export interface ChildCall<Result extends Json> {
  /** What the child runs. It writes each `Message` to the pipe with the number 3. */
  readonly module: URL;
  readonly folder: string;
  /** What the child has to know besides, as its second argument. Every program of this account can read it. */
  readonly given?: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** In milliseconds. */
  readonly patience: number;
  readonly isResult: (value: unknown) => value is Result;
}

/** What a program needs to run at all. No other variable reaches the code of the app. */
const variables = ["PATH", "HOME", "TMPDIR", "LANG"];
/** The `environment` for a child that loads an app. */
export const forAppCode = () => Object.fromEntries(variables.map((name) => [name, process.env[name]]));

/** A process does not take over the switch of the one that starts it. */
export const sourceMaps = ["--enable-source-maps"];

const mostBytes = 10_000_000;
/** For what is still in the pipe when the child has ended. A program that it started could keep the pipe open. */
const lastWords = 1000;
const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

type End = "answered" | "too slow" | "ended" | "thrown" | "wrong";

export async function inChild<Result extends Json>(call: ChildCall<Result>): Promise<CliAnswer<Result>> {
  const heard = new Heard(call.isResult);
  const end = await listen(call, heard);
  if (end === "answered" && heard.answer !== undefined) {
    return heard.answer;
  }
  const problem = endings[end === "answered" ? "wrong" : end](heard.loading, call.patience);
  return { ok: false, result: null, problems: [...heard.problems, problem] };
}

function listen(call: ChildCall<Json>, heard: Heard<Json>): Promise<End> {
  const child = spawn(process.execPath, [...sourceMaps, fileURLToPath(call.module), call.folder, call.given ?? ""], {
    env: { ...call.environment },
    stdio: ["ignore", "ignore", "ignore", "pipe"],
  });
  const pipe = child.stdio[3] as Readable;
  return new Promise((resolve) => {
    const timers = [setTimeout(() => finish("too slow"), call.patience)];
    // Without this, a child in an endless loop would outlive a command that somebody stops.
    const onSignal = (signal: NodeJS.Signals) => {
      finish("ended");
      process.kill(process.pid, signal);
    };
    const onExit = () => timers.push(setTimeout(() => finish("ended"), lastWords));
    const finish = (end: End) => {
      child.off("exit", onExit);
      timers.forEach(clearTimeout);
      for (const signal of signals) {
        process.off(signal, onSignal);
      }
      child.kill("SIGKILL");
      pipe.destroy();
      resolve(end);
    };
    for (const signal of signals) {
      process.on(signal, onSignal);
    }
    child.once("error", () => finish("ended"));
    child.once("exit", onExit);
    pipe.on("error", () => finish("ended"));
    pipe.once("end", () => finish("ended"));
    pipe.on("data", (bytes: Buffer) => {
      const end = heard.take(bytes);
      if (end !== undefined) {
        finish(end);
      }
    });
  });
}

class Heard<Result extends Json> {
  loading: Loading | undefined;
  readonly problems: CliProblem[] = [];
  answer: CliAnswer<Result> | undefined;
  #bytes = 0;
  #line: Buffer[] = [];
  readonly #isResult: (value: unknown) => value is Result;

  constructor(isResult: (value: unknown) => value is Result) {
    this.#isResult = isResult;
  }

  /** Gives how it ended, if it did. */
  take(bytes: Buffer): End | undefined {
    this.#bytes += bytes.length;
    if (this.#bytes > mostBytes) {
      return "wrong";
    }
    let rest = bytes;
    for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
      const end = this.#read(Buffer.concat([...this.#line, rest.subarray(0, at)]).toString());
      this.#line = [];
      rest = rest.subarray(at + 1);
      if (end !== undefined) {
        return end;
      }
    }
    this.#line.push(rest);
    return undefined;
  }

  #read(line: string): End | undefined {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return "wrong";
    }
    if (has(message, { loading: isLoading })) {
      this.loading = message.loading;
    } else if (has(message, { problems: isProblems })) {
      // One by one: as arguments of one call, very many would throw.
      for (const problem of message.problems) {
        this.problems.push(problem);
      }
    } else if (has(message, { answer: this.#isAnswer })) {
      this.answer = message.answer;
      return "answered";
    } else {
      return has(message, { thrown: isTrue }) ? "thrown" : "wrong";
    }
    return undefined;
  }

  readonly #isResultOrNone = (value: unknown): value is Result | null => value === null || this.#isResult(value);
  readonly #isAnswer = (value: unknown): value is CliAnswer<Result> =>
    has(value, { ok: isBoolean, result: this.#isResultOrNone, problems: isProblems }) &&
    // With a mistake in the app, a command may have no result at all.
    (!value.ok || this.#isResult(value.result)) &&
    value.ok === (value.problems.length === 0);
}

type Test<T> = (value: unknown) => value is T;
type Tested<Tests> = { [Name in keyof Tests]: Tests[Name] extends Test<infer T> ? T : never };

/** An object with these names and no other one, each with a value of the right form. */
export const has = <Tests extends Readonly<Record<string, Test<unknown>>>>(
  value: unknown,
  tests: Tests,
): value is Tested<Tests> =>
  typeof value === "object" &&
  value !== null &&
  Object.keys(value).length === Object.keys(tests).length &&
  Object.entries(tests).every(([name, isRight]) => Object.hasOwn(value, name) && isRight(Reflect.get(value, name)));

const isText: Test<string> = (value) => typeof value === "string";
const isBoolean: Test<boolean> = (value) => typeof value === "boolean";
const isTrue: Test<true> = (value) => value === true;
export const isTexts: Test<string[]> = (value): value is string[] => Array.isArray(value) && value.every(isText);
const isProblem: Test<CliProblem> = (value): value is CliProblem =>
  has(value, { code: isText, where: isTexts, message: isText, fix: isText });
export const isProblems: Test<CliProblem[]> = (value): value is CliProblem[] =>
  Array.isArray(value) && value.every(isProblem);
const isLoading: Test<Loading> = (value): value is Loading =>
  has(value, { plugin: isText }) || has(value, { file: isText });

const nameOf = (loading: Loading) => safeText("plugin" in loading ? loading.plugin : loading.file);

const internal = (message: string, loading: Loading | undefined, fix: string): CliProblem => ({
  code: "cli.internal_error",
  where: loading ? [nameOf(loading)] : [],
  message: loading ? `${message} ${nameOf(loading)} was loaded last. ${anyCode}` : message,
  fix: loading ? `${fix}, first in ${nameOf(loading)}.` : "report it.",
});
const anyCode =
  "Any code in the process may have done it, such as a timer of another plugin or a condition of an access rule.";

const endings: Record<Exclude<End, "answered">, (loading: Loading | undefined, patience: number) => CliProblem> = {
  "too slow": (loading, patience) =>
    loading === undefined
      ? internal(`There was no answer after ${patience / 1000} seconds.`, loading, "")
      : {
          code: "plugin" in loading ? "plugin.load_failed" : "app.load_failed",
          where: [nameOf(loading)],
          message: `There was no answer after ${patience / 1000} seconds. ${nameOf(loading)} was loading then. ${anyCode}`,
          fix: `look for code that never ends, first in ${nameOf(loading)}.`,
        },
  ended: (loading) =>
    internal(
      "The process ended without an answer.",
      loading,
      "look for code that ends the process, such as process.exit",
    ),
  thrown: (loading) =>
    internal(
      "Something threw an error that nobody caught. Its text is left out, because it could hold a password.",
      loading,
      "look for code that throws",
    ),
  wrong: (loading) =>
    internal(
      "The answer is too large or has a wrong form.",
      loading,
      "look for code that writes to files it did not open",
    ),
};
