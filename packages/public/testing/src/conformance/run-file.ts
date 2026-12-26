// Runs one file with tests of an author on one setup, in processes of its own (RFC 33 rules 27 and 34).
import { randomBytes } from "node:crypto";
import { extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { endOf, errorIn, type OutsideCall, startGuarded } from "../guard/guard.ts";
import type { Written } from "./record.ts";
import { leftOut, type Told } from "./told.ts";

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
  /** How often a file runs at most. A test can have another name each time, and then leaving it out does not help. */
  readonly runs: number;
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
  /** What each test sent and stored, if somebody compares. By `begins` of `Told`. */
  readonly written: ReadonlyMap<string, Written>;
  readonly outside: readonly OutsideCall[];
  /** How the names begin of databases that may be left, because the server did not remove them. */
  readonly left: readonly string[];
}

const besides = (name: string) => new URL(`${name}${extname(import.meta.url)}`, import.meta.url).href;
const flags = [
  ...["--import", besides("tell"), "--test-reporter", besides("reporter"), "--test-reporter-destination", "stdout"],
];
/** Without the number of `begins`. */
export const nameOf = (id: string) => id.slice(id.indexOf(":") + 1);

/** What the process told until now. */
class Heard {
  readonly tests: Ended[] = [];
  readonly calls = new Map<number, { readonly in: string | undefined; readonly timer: NodeJS.Timeout }>();
  readonly written = new Map<string, Written>();
  count = 0;
  isOver = false;
  exitIn: string | undefined;
  readonly #open: string[] = [];

  /** Those that began and did not end, without those around them. With a name, only those that have it, if one does. */
  open(name?: string): readonly string[] {
    const named = this.#open.filter((id) => nameOf(id) === name);
    return named.length > 0
      ? named
      : this.#open.filter((id) => !this.#open.some((other) => nameOf(other).startsWith(`${nameOf(id)} > `)));
  }

  hear(told: Told, late: (test: string | undefined) => void, callMs: number): void {
    if ("begins" in told) {
      this.#open.push(told.begins);
    } else if ("ends" in told) {
      const at = this.#open.indexOf(told.ends);
      this.#open.splice(at, at < 0 ? 0 : 1);
    } else if ("test" in told) {
      this.tests.push(told);
    } else if ("written" in told) {
      this.written.set(told.written, told);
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
    if (typeof told !== "object" || told === null || "what" in told) {
      return undefined;
    }
    const { begins = "", ends = "", test = "", written = "" } = told as Readonly<Record<string, unknown>>;
    const { calls = [], stored = [] } = told as Readonly<Record<string, unknown>>;
    const isWhole =
      [begins, ends, test, written].every((one) => typeof one === "string") &&
      [calls, stored].every((one) => Array.isArray(one));
    return isWhole ? (told as Told) : undefined;
  } catch {
    return undefined; // The code under test can write there too.
  }
}

async function runOnce(file: string, environment: NodeJS.ProcessEnv, skipped: readonly string[], limits: Limits) {
  // One that this process has, when it is a test itself, would change what the other tells.
  const { NODE_TEST_CONTEXT: _, ...env } = environment;
  const heard = new Heard();
  let lost: { readonly why: "call" | "time"; readonly in?: string | undefined } | undefined;
  const stop = (why: NonNullable<typeof lost>) => {
    lost ??= why;
    started.child.kill("SIGKILL");
  };
  const late = (test: string | undefined) => stop({ why: "call", in: test });
  const started = startGuarded(
    fileURLToPath(besides("entry")),
    { ...env, [leftOut]: JSON.stringify(skipped) },
    {
      flags: [...flags, "--import", pathToFileURL(file).href],
      hear(line) {
        const told = toldIn(line);
        if (told !== undefined) {
          heard.hear(told, late, limits.callMs);
        }
      },
    },
  );
  const limit = setTimeout(() => stop({ why: "time" }), limits.fileMs);
  const ended = await endOf(started);
  clearTimeout(limit);
  for (const { timer } of heard.calls.values()) {
    clearTimeout(timer);
  }
  return { heard, lost, ...ended };
}

type Once = Awaited<ReturnType<typeof runOnce>>;

/** Nothing when every test is over, however it ended. `ids`: the tests to leave out the next time. */
function lostIn(
  { heard, lost, code, errors }: Once,
  isWhole: boolean,
): { lost: readonly Lost[]; ids: readonly string[] } {
  const broken: Lost = { why: "broken", error: errorIn(errors) };
  if (heard.isOver) {
    // Such as an error after the end of a test. One that was left out gives a code too.
    const isBroken = isWhole && code !== 0 && !heard.tests.some(({ state }) => state === "failed");
    return { lost: isBroken ? [broken] : [], ids: [] };
  }
  const ids = heard.open(lost === undefined ? heard.exitIn : lost.in);
  const why = lost?.why ?? "exit";
  if (ids.length > 0) {
    return { lost: [...new Set(ids.map(nameOf))].map((test) => ({ test, why })), ids };
  }
  // Node.js ends with 13 when a file waits for something that never comes.
  return { lost: [lost === undefined && code !== 0 && code !== 13 ? broken : { why }], ids };
}

/** Runs the file again without a test that did not end. The tests and calls of the last run count. */
export async function runFile(file: string, { environment, clean }: Setup, limits: Limits): Promise<FileRun> {
  const lost: Lost[] = [];
  const outside: OutsideCall[] = [];
  const left: string[] = [];
  const skipped: string[] = [];
  for (let run = 1; ; run += 1) {
    const mark = randomBytes(4).toString("hex");
    const once = await runOnce(file, { ...environment, APP_TEST_RUN: mark }, skipped, limits);
    outside.push(...once.outside);
    const now = lostIn(once, skipped.length === 0);
    lost.push(...now.lost);
    if (now.lost.length > 0) {
      await clean(mark).catch(() => left.push(`check_${mark}`)); // The result of the tests stays what it is.
    }
    if (now.ids.length === 0 || run === limits.runs) {
      const { tests, count, written } = once.heard;
      return { lost, outside, left, tests, calls: count, written };
    }
    skipped.push(...now.ids);
  }
}
