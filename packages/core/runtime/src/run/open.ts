// Opens the database of an app before its plugins start, and closes it after they stopped (RFC 20 rules 36, 38 and 45).
import { randomUUID } from "node:crypto";
import { ListElsewhereError, makeDefaultWorkspace } from "@unpublished/control-plane";
import {
  announce,
  type Database,
  DatabaseError,
  fits,
  type History,
  type MigrationProblem,
  openDatabase,
  openDirectory,
  withdraw,
} from "@unpublished/database";
import type { AppDatabase } from "../prepare/prepare.ts";
import type { PurposeKey } from "./page-key.ts";

export interface OpenProblem {
  readonly code: DatabaseError["code"] | ListElsewhereError["code"];
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
/** The database of a running app. */
export interface OpenApp {
  readonly database: Database;
  /** Under which it is known that this process uses the release. */
  readonly processId: string;
  /** The ID of the one workspace that the app has. */
  readonly workspaceId: string;
  /** With which it makes and reads the marks of pages. */
  readonly markKeys: readonly PurposeKey[];
}
export type Opened =
  | { readonly ok: true; readonly open: OpenApp }
  | { readonly ok: false; readonly problem: OpenProblem | MigrationProblem };

const wholeStop = 40_000; // Milliseconds, as for the plugins (RFC 11 rules 18 and 23).
const afterError = 5_000;
const longestFarewell = 1_000;

/** Opens the database, and says that this release uses it. Gives it only if it is right for this release (rule 36). */
export async function open(options: AppDatabase, history: History, markKeys: OpenApp["markKeys"]): Promise<Opened> {
  let opened: Pick<OpenApp, "database" | "processId"> | undefined;
  try {
    opened = { database: await openDatabase(options), processId: randomUUID() };
    await announce(opened.database, history, opened.processId);
    const problem = await fits(opened.database, history);
    if (problem === undefined) {
      return { ok: true, open: { ...opened, workspaceId: await makeWorkspace(options), markKeys } };
    }
    await leave(opened, AbortSignal.timeout(longestFarewell));
    return { ok: false, problem };
  } catch (error) {
    await (opened === undefined ? undefined : leave(opened, AbortSignal.timeout(longestFarewell)));
    if (error instanceof ListElsewhereError) {
      const fix = 'do that, or name the database of another app in "databaseName".';
      return { ok: false, problem: { code: error.code, message: error.message, where: ['settings["core"]'], fix } };
    }
    if (!(error instanceof DatabaseError)) {
      throw error;
    }
    return { ok: false, problem: problemOf(error) };
  }
}

/** The one of an app with a single customer is there from the first start (RFC 35 rule 6). No setting says "many" yet. */
async function makeWorkspace(options: AppDatabase): Promise<string> {
  const directory = await openDirectory({ ...options, max: 1 });
  try {
    const id = await makeDefaultWorkspace(directory, "one");
    if (id === undefined) {
      throw new TypeError("An app with one workspace has none.");
    }
    return id;
  } finally {
    await directory.close();
  }
}

/** What is not done in time is broken off when the process ends. A row that is left counts as gone after a minute. */
async function leave(
  { database, processId }: Pick<OpenApp, "database" | "processId">,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    return;
  }
  const isOver = new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve());
  });
  const isDone = withdraw(database, processId)
    .catch(() => {})
    .then(() => database.close(signal));
  await Promise.race([isDone, isOver]);
}

function problemOf({ code, message }: DatabaseError): OpenProblem {
  const where = ['settings["core"]'];
  if (code === "database.unsupported_server") {
    return { code, message, where, fix: 'do that, or name another server in "databaseHost" and "databasePort".' };
  }
  const settings = ["databaseHost", "databasePort", "databaseName", "databaseUser", "databasePassword"];
  return {
    code,
    message: "The database cannot be used now, so no plugin was started.",
    where,
    fix: `check that it runs, and that ${settings.map((name) => `"${name}"`).join(", ")} and "databaseTls" are right.`,
  };
}

/** The time that the stop of an app has left. It counts from the first time that somebody asked, and never gets longer. */
export class StopTime {
  readonly #over = new AbortController();
  #end = Number.POSITIVE_INFINITY;
  #timer: NodeJS.Timeout | undefined;

  /** Asked a second time, a stop is cut off. */
  ask(): void {
    this.#limit(this.#end === Number.POSITIVE_INFINITY ? wholeStop : 0);
  }

  fail(): void {
    this.#limit(afterError);
  }

  /** For a stop that the app itself began, because a plugin could not start. */
  begin(): void {
    this.#limit(wholeStop);
  }

  #limit(ms: number): void {
    this.#end = Math.min(this.#end, performance.now() + ms);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#over.abort(), Math.max(0, this.#end - performance.now()));
  }

  close(open: OpenApp): Promise<void> {
    return leave(open, this.#over.signal);
  }
}
