// Runs the code of a migration in a process of its own, which reaches no file, no network and no password.
import { type ChildProcess, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MigrationProblem, Outcome } from "../../plan/plan.ts";
import { type CodeFolder, codeFolder } from "./code-folder.ts";
import type { ChildAnswer, ChildQuestion, CodeChange, CodePlace, RecordResult, RecordValues } from "./messages.ts";

export type { CodeChange, CodePlace, RecordValues } from "./messages.ts";

export interface MigrationFile {
  /** From the folder of the app. */
  readonly file: string;
  readonly text: string;
}
/** Why a record stays as it is. */
export type LeftBecause = "threw" | "nothing" | "promise" | "no answer";
export type WorkedOut = { readonly values: RecordValues } | { readonly left: LeftBecause; readonly at?: CodePlace };

export interface CodeLimits {
  readonly groupMs: number;
  /** For one record, once a group gave no answer. */
  readonly recordMs: number;
  readonly mostRecords: number;
  readonly mostBytes: number;
  /** Of the whole process. The limit of Node.js holds for its heap alone, and a `Buffer` lies outside of that. */
  readonly memoryBytes: number;
  /** Each loading of the file keeps some memory. */
  readonly groupsOfProcess: number;
}
const usual: CodeLimits = {
  ...{ groupMs: 30_000, recordMs: 1000 },
  ...{ mostRecords: 1000, mostBytes: 8_000_000, memoryBytes: 512_000_000, groupsOfProcess: 5000 },
};
const mostSilent = 100;

export interface ClosedCode {
  readonly changes: readonly CodeChange[];
  /** Whether the code printed something. Nobody hears what. */
  readonly hasPrinted: () => boolean;
  /**
   * `records` are of this workspace. The results come in their order. Another workspace gets a new process: the code can keep a
   * value where loading the file anew does not reach, such as `globalThis`, and working each group out twice does not notice it.
   */
  work(
    change: number,
    workspaceId: string,
    records: readonly RecordValues[],
  ): Promise<Outcome<{ readonly results: readonly WorkedOut[] }>>;
  close(): void;
}

/** Loads the file once, and says what it is about. */
export async function openCode(
  code: MigrationFile,
  limits: CodeLimits = usual,
): Promise<Outcome<{ readonly code: ClosedCode }>> {
  const running = new Running(code, limits);
  const answer = await running.ask({ describe: true }, limits.groupMs);
  if (answer !== undefined && "changes" in answer && areChanges(answer.changes)) {
    return { ok: true, code: running.opened(answer.changes) };
  }
  running.close();
  return { ok: false, problems: [refusal(code, answer)] };
}

const invalid = ({ file }: MigrationFile, message: string, fix: string, at?: CodePlace): MigrationProblem => ({
  ...{ code: "migration.invalid_code", message, fix },
  where: [{ file, ...(at && { place: `line ${at.line}, column ${at.column}` }) }],
});

const onlyFunctions = "leave only `changeRecords` and functions in it.";
const refusals = {
  import: [
    "The code of a migration imports something else than the framework.",
    'import only `changeRecords`, `Decimal` and `Money` from "@unpublished/sdk", and types.',
  ],
  export: [
    "The file has no default export that `changeRecords` made.",
    "write `export default changeRecords<Before, After>()(…)`, or a list of these.",
  ],
  syntax: ["This is no code that can run.", "correct it. Your editor shows the place."],
  threw: ["The file throws an error when it is loaded.", "leave only `changeRecords` and functions at its top level."],
} as const;

function refusal(code: MigrationFile, answer: ChildAnswer | undefined): MigrationProblem {
  if (answer === undefined) {
    return invalid(code, "The file gave no answer when it was loaded.", "take out what never ends in it.");
  }
  if (!("refused" in answer) || !isRefusal(answer.refused) || !isPlace(answer.at)) {
    return invalid(code, "The file gave another answer than the one that it was asked for.", onlyFunctions);
  }
  const [message, fix] = refusals[answer.refused];
  return invalid(code, message, fix, answer.at);
}

/** One process, and a new one in its place when it ends. */
class Running {
  readonly #code: MigrationFile;
  readonly #limits: CodeLimits;
  #child: ClosedChild | undefined;
  #groups = 0;
  /** Whose records the process has seen. */
  #workspaceId: string | undefined;
  #isWorking = false;
  /** Whoever opened it wants nothing more of it, also while it works. */
  #isOver = false;
  #hasPrinted = false;
  /** Records without an answer, one after the other. */
  #silent = 0;

  constructor(code: MigrationFile, limits: CodeLimits) {
    this.#code = code;
    this.#limits = limits;
  }

  /** Every question with records comes through here, also the first one of a new process. */
  async ask(question: ChildQuestion, patience: number, workspaceId?: string): Promise<ChildAnswer | undefined> {
    if (this.#workspaceId !== undefined && this.#workspaceId !== workspaceId) {
      this.close();
    }
    if (this.#isOver) {
      return undefined;
    }
    this.#workspaceId = workspaceId;
    this.#child ??= new ClosedChild(this.#code.text, this.#limits.memoryBytes);
    const child = this.#child;
    const answer = await child.ask(question, patience);
    this.#hasPrinted ||= child.hasPrinted;
    if (answer === undefined) {
      this.close();
    }
    return answer;
  }

  close(): void {
    this.#child?.end();
    this.#child = undefined;
    this.#groups = 0;
    this.#workspaceId = undefined;
  }

  opened(changes: readonly CodeChange[]): ClosedCode {
    return {
      changes,
      hasPrinted: () => this.#hasPrinted,
      close: () => {
        this.#isOver = true;
        this.close();
      },
      work: async (change, workspaceId, records) => {
        if (this.#isWorking) {
          // Two workspaces would end each other's process, and all their records would seem to have no answer.
          throw new TypeError(
            "This process is at work already. Open the code once for each that runs at the same time.",
          );
        }
        this.#isWorking = true;
        try {
          return await this.#all(change, workspaceId, records);
        } finally {
          this.#isWorking = false;
        }
      },
    };
  }

  async #all(change: number, workspaceId: string, records: readonly RecordValues[]) {
    const results: WorkedOut[] = [];
    for (const group of groupsOf(records, this.#limits)) {
      const worked = await this.#group(change, workspaceId, group);
      if (!worked.ok) {
        this.close();
        return worked;
      }
      for (const one of worked.results) {
        results.push(one);
      }
    }
    return { ok: true, results } as const;
  }

  async #group(
    change: number,
    workspaceId: string,
    records: readonly RecordValues[],
  ): Promise<Outcome<{ readonly results: readonly WorkedOut[] }>> {
    if (this.#groups >= this.#limits.groupsOfProcess) {
      this.close();
    }
    this.#groups += 1;
    const worked = await this.#twice(change, workspaceId, records, this.#limits.groupMs);
    if (worked !== undefined) {
      this.#silent = 0;
      return worked;
    }
    const results: WorkedOut[] = [];
    for (const record of records) {
      const one = await this.#twice(change, workspaceId, [record], this.#limits.recordMs);
      if (one?.ok === false) {
        return one;
      }
      this.#silent = one === undefined ? this.#silent + 1 : 0;
      if (this.#silent >= mostSilent) {
        const message = `The code gave no answer for ${mostSilent} records, one after the other.`;
        return { ok: false, problems: [invalid(this.#code, message, "take out what never ends in it.")] };
      }
      results.push(one?.results[0] ?? { left: "no answer" });
    }
    return { ok: true, results };
  }

  /** The second time in the opposite order. Nothing if there was no answer. */
  async #twice(
    change: number,
    workspaceId: string,
    records: readonly RecordValues[],
    patience: number,
  ): Promise<Outcome<{ readonly results: readonly RecordResult[] }> | undefined> {
    const first = await this.ask({ change, records, turned: false }, patience, workspaceId);
    const second = first && (await this.ask({ change, records, turned: true }, patience, workspaceId));
    if (first === undefined || second === undefined) {
      return undefined;
    }
    if (!isAnswerFor(first, records) || !isAnswerFor(second, records)) {
      const message = "The code gave another answer than the one that it was asked for.";
      return { ok: false, problems: [invalid(this.#code, message, onlyFunctions)] };
    }
    const at = first.results.findIndex((one, index) => sameText(one) !== sameText(second.results[index]));
    if (at !== -1) {
      const message = "The code gave two different results for the same record.";
      const fix =
        "work with nothing but the record that `change` gets: no variable outside of it, no time and no chance.";
      return { ok: false, problems: [invalid(this.#code, message, fix)] };
    }
    return { ok: true, results: first.results };
  }
}

/** The order of the names says nothing. */
const sameText = (one: RecordResult | undefined): string =>
  one !== undefined && "values" in one
    ? JSON.stringify(Object.entries(one.values).toSorted(([a], [b]) => (a < b ? -1 : 1)))
    : JSON.stringify(one);

/** The code could have written the answer itself. */
const areChanges = (changes: unknown): boolean =>
  Array.isArray(changes) &&
  changes.every(
    (one: unknown) =>
      isObject(one) && typeof one["collection"] === "string" && areTexts(one["from"]) && areTexts(one["to"]),
  );
const areTexts = (value: unknown) => Array.isArray(value) && value.every((one) => typeof one === "string");

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isAnswerFor(
  answer: ChildAnswer,
  { length }: readonly RecordValues[],
): answer is { readonly results: readonly RecordResult[] } {
  return (
    "results" in answer &&
    Array.isArray(answer.results) &&
    answer.results.length === length &&
    answer.results.every(
      (one: unknown) => isObject(one) && (isObject(one["values"]) || (isReason(one["left"]) && isPlace(one["at"]))),
    )
  );
}

const isRefusal = (refused: unknown) => typeof refused === "string" && Object.hasOwn(refusals, refused);
const isReason = (left: unknown) => left === "threw" || left === "nothing" || left === "promise";
/** It goes into messages, and a text there could be a value, or signs that change a terminal. */
const isPlace = (at: unknown): boolean =>
  at === undefined || (isObject(at) && Number.isSafeInteger(at["line"]) && Number.isSafeInteger(at["column"]));

/** One that is larger than a group goes alone. */
export function groupsOf(
  records: readonly RecordValues[],
  { mostRecords, mostBytes }: Pick<CodeLimits, "mostRecords" | "mostBytes">,
): RecordValues[][] {
  const groups: RecordValues[][] = [];
  let group: RecordValues[] = [];
  let bytes = 0;
  for (const record of records) {
    const size = Buffer.byteLength(JSON.stringify(record));
    if (group.length > 0 && (group.length === mostRecords || bytes + size > mostBytes)) {
      groups.push(group);
      [group, bytes] = [[], 0];
    }
    group.push(record);
    bytes += size;
  }
  return group.length > 0 ? [...groups, group] : groups;
}

const lookMs = 50;
/** What the process has in memory now. Only Linux says so in a file, so elsewhere only the limit of the heap holds. */
async function memoryOf(pid: number | undefined): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, "utf8").catch(() => "");
  return Number(/^VmRSS:\s+(\d+) kB$/mu.exec(status)?.[1] ?? 0) * 1024;
}

/**
 * Between two looks, the process can take more than a small container has. Then Linux has to end something, and with this it takes
 * the closed process first and not the run. Where that cannot be said, all goes on without it.
 */
const endFirst = (pid: number | undefined): Promise<void> =>
  writeFile(`/proc/${pid}/oom_score_adj`, "1000").catch(() => {});

/** The most that an answer can be: each text of a group can come back, and longer than it was. */
const mostAnswer = 64_000_000;

class ClosedChild {
  hasPrinted = false;
  readonly #folder: CodeFolder;
  readonly #child: ChildProcess;
  readonly #memoryBytes: number;
  readonly #input: Writable;
  #heard: Buffer[] = [];
  #size = 0;
  #waiting: ((answer: ChildAnswer | undefined) => void) | undefined;
  #isOver = false;

  constructor(code: string, memoryBytes: number) {
    this.#memoryBytes = memoryBytes;
    const main = realpathSync(fileURLToPath(new URL(`code-child${extname(import.meta.url)}`, import.meta.url)));
    this.#folder = codeFolder(code);
    const { path, contracts, code: file } = this.#folder;
    const reads = [main, path].map((one) => `--allow-fs-read=${one}`);
    const start = [main, pathToFileURL(file).href, pathToFileURL(contracts).href];
    this.#child = spawn(process.execPath, ["--permission", ...reads, "--max-old-space-size=128", ...start], {
      env: {},
      cwd: path,
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    });
    void endFirst(this.#child.pid);
    const { stdin, stdout, stderr, stdio } = this.#child;
    this.#input = stdin as Writable;
    this.#input.on("error", () => this.end());
    for (const printed of [stdout, stderr] as Readable[]) {
      printed.on("data", () => {
        this.hasPrinted = true;
      });
    }
    const answers = stdio[3] as Readable;
    answers.on("error", () => this.end());
    answers.on("data", (bytes: Buffer) => this.#hear(bytes));
    this.#child.once("error", () => this.end());
    this.#child.once("exit", () => this.end());
  }

  #send(line: object): void {
    this.#input.write(`${JSON.stringify(line)}\n`);
  }

  /** Nothing if the process ended, was too slow, or said something that is no answer. */
  async ask(question: ChildQuestion, patience: number): Promise<ChildAnswer | undefined> {
    if (this.#isOver) {
      return undefined;
    }
    const { promise, resolve } = Promise.withResolvers<ChildAnswer | undefined>();
    this.#waiting = resolve;
    const timer = setTimeout(() => this.end(), patience);
    const look = setInterval(async () => {
      if ((await memoryOf(this.#child.pid)) > this.#memoryBytes) {
        this.end();
      }
    }, lookMs);
    this.#send(question);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      clearInterval(look);
      this.#waiting = undefined;
    }
  }

  #hear(bytes: Buffer): void {
    const end = bytes.indexOf("\n");
    this.#size += bytes.length;
    this.#heard.push(bytes);
    if (this.#waiting === undefined || this.#size > mostAnswer) {
      this.end(); // An answer that nobody asked for.
      return;
    }
    if (end === -1) {
      return;
    }
    const text = Buffer.concat(this.#heard).toString();
    [this.#heard, this.#size] = [[], 0];
    const answer = readAnswer(text);
    if (answer === undefined) {
      this.end();
    }
    this.#waiting?.(answer);
  }

  end(): void {
    this.#isOver = true;
    this.#child.kill("SIGKILL");
    this.#folder.remove();
    this.#waiting?.(undefined);
  }
}

/** One line, and nothing behind it. */
function readAnswer(text: string): ChildAnswer | undefined {
  if (text.indexOf("\n") !== text.length - 1) {
    return undefined;
  }
  try {
    const answer: unknown = JSON.parse(text);
    return isObject(answer) ? (answer as unknown as ChildAnswer) : undefined;
  } catch {
    return undefined;
  }
}
