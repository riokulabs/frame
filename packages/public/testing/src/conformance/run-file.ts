// Runs one file with tests of an author on one setup, in processes of its own (RFC 33 rules 27 and 34).
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { extname } from "node:path";
import { type OutsideCall, startGuarded } from "../guard/guard.ts";
import type { Told } from "./told.ts";

/** Where a file runs. */
export interface Setup {
  /** Names the setup for `testApp`. */
  readonly environment: NodeJS.ProcessEnv;
  /** Removes what a process with this mark left on the server. */
  readonly clean: (mark: string) => Promise<void>;
}
export interface Limits {
  /** For the process. */
  readonly fileMs: number;
  /** For one call of a client. */
  readonly callMs: number;
}
export type Ended = Extract<Told, { readonly state: string }>;
export interface Lost {
  /** Absent: it is not known which one, or the file has none. */
  readonly test?: string;
  /** `call`: one had no answer. `time`: the process was not over. `exit`: it ended by itself. `broken`: it cannot run. */
  readonly why: "call" | "time" | "exit" | "broken";
  readonly error?: string;
}
export interface FileRun {
  readonly tests: readonly Ended[];
  readonly lost: readonly Lost[];
  readonly calls: number;
  readonly outside: readonly OutsideCall[];
  /** How the names begin of databases that may be left, because the server did not remove them. */
  readonly left: readonly string[];
}

const besides = (name: string) => new URL(`${name}${extname(import.meta.url)}`, import.meta.url).href;
const flags = [
  ...["--import", besides("tell"), "--test-reporter", besides("reporter"), "--test-reporter-destination", "stdout"],
  "--test-force-exit", // A test may leave a timer.
];

/** Such as `--test-skip-pattern=/^a(?: > | )b$/`. Node.js puts a space where the full name has the sign. */
const without = (test: string) => {
  const name = test.split(" > ").map((part) => part.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
  return `--test-skip-pattern=/^${name.join("(?: > | )")}$/`;
};

/** What the process told until now. */
class Heard {
  readonly tests: Ended[] = [];
  readonly calls = new Map<number, { readonly in: string | undefined; readonly timer: NodeJS.Timeout }>();
  count = 0;
  isOver = false;
  exitIn: string | undefined;
  readonly #open: string[] = [];

  /** Those that began and did not end, without those around them. */
  open(): readonly string[] {
    return this.#open.filter((name) => !this.#open.some((other) => other.startsWith(`${name} > `)));
  }

  hear(told: Told, late: (test: string | undefined) => void, callMs: number): void {
    if ("begins" in told) {
      this.#open.push(told.begins);
    } else if ("ends" in told) {
      this.#open.splice(this.#open.indexOf(told.ends), 1);
    } else if ("test" in told) {
      this.tests.push(told);
    } else if ("over" in told) {
      this.isOver = true;
    } else if ("exit" in told) {
      this.exitIn = told.in;
    } else if (told.is === "begun") {
      this.count += 1;
      this.calls.set(told.call, { in: told.in, timer: setTimeout(() => late(told.in), callMs) });
    } else {
      clearTimeout(this.calls.get(told.call)?.timer);
      this.calls.delete(told.call);
    }
  }
}

function toldIn(line: string): Told | undefined {
  try {
    const told: unknown = JSON.parse(line);
    return typeof told === "object" && told !== null && !("what" in told) ? (told as Told) : undefined;
  } catch {
    return undefined; // The code under test can write there too.
  }
}

const mostOutput = 64 * 1024;

async function runOnce(file: string, environment: NodeJS.ProcessEnv, skipped: readonly string[], limits: Limits) {
  // One that this process has, when it is a test itself, would change what the other tells.
  const { NODE_TEST_CONTEXT: _, ...env } = environment;
  const heard = new Heard();
  let lost: Lost | undefined;
  const stop = (why: Lost) => {
    lost ??= why;
    child.kill("SIGKILL");
  };
  const late = (test: string | undefined) => stop({ why: "call", ...(test !== undefined && { test }) });
  const { child, outsideCalls } = startGuarded(file, env, {
    flags: [...flags, ...skipped.map(without)],
    hear(line) {
      const told = toldIn(line);
      if (told !== undefined) {
        heard.hear(told, late, limits.callMs);
      }
    },
  });
  const limit = setTimeout(() => stop({ why: "time" }), limits.fileMs);
  const end = () => child.kill("SIGKILL");
  process.once("exit", end);
  let errors = "";
  child.stdout?.resume();
  child.stderr?.setEncoding("utf8").on("data", (text: string) => {
    errors = (errors + text).slice(-mostOutput);
  });
  const closed = once(child, "close");
  const outside = await outsideCalls;
  const [code] = await closed;
  process.off("exit", end);
  clearTimeout(limit);
  for (const { timer } of heard.calls.values()) {
    clearTimeout(timer);
  }
  return { heard, lost, outside, code: Number(code ?? 1), errors };
}

type Once = Awaited<ReturnType<typeof runOnce>>;

/** Such as "SyntaxError: ...". What stands around it has paths and a stack. */
const errorIn = (text: string) => /^(?:\w*Error\b.*|Uncaught .*)$/m.exec(text)?.[0] ?? "";

/** Nothing when every test is over, however it ended. */
function lostIn({ heard, lost, code, errors }: Once): readonly Lost[] {
  const isBroken = code !== 0 && !heard.tests.some(({ state }) => state === "failed");
  if (heard.isOver) {
    return isBroken ? [{ why: "broken", error: errorIn(errors) }] : [];
  }
  const why = lost?.why ?? "exit";
  const known = lost?.test ?? (lost === undefined ? heard.exitIn : undefined);
  const tests = known === undefined ? heard.open() : [known];
  if (tests.length > 0) {
    return [...new Set(tests)].map((test) => ({ test, why }));
  }
  return lost === undefined && code !== 0 ? [{ why: "broken", error: errorIn(errors) }] : [{ why }];
}

/** Runs the file again without a test that did not end. The tests and calls of the last run count. */
export async function runFile(file: string, { environment, clean }: Setup, limits: Limits): Promise<FileRun> {
  const lost: Lost[] = [];
  const outside: OutsideCall[] = [];
  const left: string[] = [];
  const skipped = new Set<string>();
  for (;;) {
    const mark = randomBytes(4).toString("hex");
    const once = await runOnce(file, { ...environment, APP_TEST_RUN: mark }, [...skipped], limits);
    outside.push(...once.outside);
    const now = lostIn(once);
    lost.push(...now);
    if (now.length > 0) {
      await clean(mark).catch(() => left.push(`check_${mark}`)); // The result of the tests stays what it is.
    }
    const more = now.flatMap(({ test }) => (test === undefined || skipped.has(test) ? [] : [test]));
    if (more.length === 0) {
      return { lost, outside, left, tests: once.heard.tests, calls: once.heard.count };
    }
    for (const test of more) {
      skipped.add(test);
    }
  }
}
