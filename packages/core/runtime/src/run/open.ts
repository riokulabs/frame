// Opens the database of an app before its plugins start, and closes it after they stopped (RFC 20 rules 36, 38 and 45).
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { ListElsewhereError, makeDefaultWorkspace, UnknownPlacementError } from "@unpublished/control-plane";
import { makeTokenStore, TokenKeyRing, type TokenKeys, type TokenStore } from "@unpublished/data";
import {
  announce,
  type ConnectionsFound,
  clockOf,
  type Database,
  type DatabaseClock,
  DatabaseError,
  fits,
  type History,
  listFits,
  type MigrationProblem,
  type NightlyWork,
  type NightProblem,
  openDatabase,
  openDirectory,
  type ProcessAbout,
  type SignsOfLife,
  startNightlyWork,
  startSigns,
  tokenKeysOf,
  withdraw,
} from "@unpublished/database";
import type { AppDatabase } from "../prepare/prepare.ts";
import type { AppKeys } from "./page-key.ts";

export interface OpenProblem {
  readonly code: (DatabaseError | ListElsewhereError | UnknownPlacementError)["code"] | "settings.invalid_value";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
/** The database of a running app, and what the app keeps with it. */
export interface OpenedDatabase extends AppKeys {
  /** With the records, and with everything else of a company. */
  readonly database: Database;
  /**
   * With the list of companies, the keys for tokens, the accounts and the tries that are counted. In an app with one
   * company it is the same as `database`. Nobody waits for one of the two while they hold a connection to the other.
   */
  readonly control: Database;
  /** Under which it is known that this process uses the release. */
  readonly processId: string;
  /** They say so again and again, until the database is closed. */
  readonly signs: SignsOfLife;
  /** The time for all that the app decides or saves by one. */
  readonly clock: DatabaseClock;
  /** Makes the months of the history and deletes old repeat keys, until the database is closed. */
  readonly nightly: NightlyWork;
  /** The ID of the one workspace that the app has. Absent in an app with many. */
  readonly workspaceId?: string;
  readonly tokens: TokenStore;
  /** For the seals of tokens and of sign-ins. */
  readonly tokenKeys: TokenKeys;
}
/** Until a request can say which company it is for, an app answers for one alone. */
export type ServedDatabase = OpenedDatabase & Required<Pick<OpenedDatabase, "workspaceId">>;
/** `attemptsToOpen` opens an app with many companies too, and no request reaches such a one yet. */
export function servedOf({ workspaceId, ...open }: OpenedDatabase): ServedDatabase {
  if (workspaceId === undefined) {
    throw new TypeError("An app with many companies cannot answer requests yet.");
  }
  return { ...open, workspaceId };
}
export type Opened =
  | { readonly ok: true; readonly open: OpenedDatabase }
  | { readonly ok: false; readonly problem: OpenProblem | MigrationProblem };

const wholeStop = 40_000; // Milliseconds, as for the plugins (RFC 11 rules 18 and 23).
const afterError = 5_000;
const longestFarewell = 1_000;

export interface Attempts {
  /** Gives the database only if it is right for this release (rule 36). Once open, it stays open for the next attempt. */
  attempt(): Promise<Opened>;
  /**
   * For when no attempt follows. It takes back what the attempts wrote, and closes the database. It does not wait long for
   * a database that is still being opened. That one is closed as soon as it is open.
   */
  giveUp(): Promise<void>;
}

/** What the app says of itself, and what it wants to hear. */
export interface OpenWatch {
  readonly about?: ProcessAbout;
  readonly onSignFailure?: (code: string) => void;
  readonly onNightProblem?: (problem: NightProblem) => void;
  readonly onSlowClock?: (tookMs: number) => void;
  readonly onManyConnections?: (found: ConnectionsFound) => void;
  readonly onDamagedKey?: (id: string) => void;
  readonly onKeysFailure?: (code: string) => void;
}

/** For the few questions about who asks and in which company. One more stands beside them, as for the other database. */
const controlConnections = 5;

/** The commands work already. Without this, the app would answer for one company alone and hide the others. */
export const manyNotServed: OpenProblem = {
  code: "settings.invalid_value",
  message: 'This release cannot serve several companies yet: "workspaces" of core is "many".',
  where: ['settings["core"]["workspaces"]'],
  fix: 'start a release that can. If the app never had more than one company, write "one" there.',
};

/** To open the database, and to say that this release uses it. */
export function attemptsToOpen(
  options: AppDatabase,
  history: History,
  keys: AppKeys,
  {
    about,
    onSignFailure = () => {},
    onNightProblem = () => {},
    onSlowClock = () => {},
    onManyConnections,
    onDamagedKey = () => {},
    onKeysFailure = () => {},
  }: OpenWatch = {},
): Attempts {
  const processId = randomUUID();
  const { controlName, ...records } = options;
  const ofControl =
    controlName === undefined
      ? undefined
      : { ...records, name: controlName, max: Math.min(options.max ?? controlConnections, controlConnections) };
  let opening: Promise<Database> | undefined;
  let openingControl: Promise<Database> | undefined;
  let announcing: Promise<void> | undefined;
  let clock: DatabaseClock | undefined;
  let signs: SignsOfLife | undefined;
  let tokenKeys: TokenKeyRing | undefined;
  let nightly: NightlyWork | undefined;
  return {
    async attempt() {
      try {
        opening ??= openDatabase(records);
        const database = await opening.catch((error: unknown) => {
          opening = undefined;
          throw error;
        });
        openingControl ??= ofControl && openDatabase(ofControl);
        const other = await openingControl?.catch((error: unknown) => {
          openingControl = undefined;
          throw error;
        });
        const control = other ?? database;
        announcing = announce(database, history, processId, about, other);
        await announcing;
        // Right behind the sign, and before anything is made: a list that is made here would hide the real one.
        const elsewhere = await listFits(database, ofControl);
        if (elsewhere !== undefined) {
          return { ok: false, problem: elsewhere };
        }
        clock ??= clockOf(database, onSlowClock);
        if (!clock.isRight) {
          await clock.start(); // Once: the next attempt has the time already.
        }
        tokenKeys ??= new TokenKeyRing((isFirst) => tokenKeysOf(control, isFirst), onDamagedKey, other !== undefined);
        signs ??= startSigns(database, {
          ...{ history, processId, onFailure: onSignFailure, onKeysFailure, clock, tokenKeys },
          ...(about && { about }),
          ...(other && { control: other }),
          ...(onManyConnections && { onManyConnections }),
        });
        const problem = await fits(database, history);
        if (problem !== undefined) {
          return { ok: false, problem };
        }
        await tokenKeys.start();
        const tokens = makeTokenStore(database, tokenKeys);
        const workspaceId = other === undefined ? await makeWorkspace(records) : undefined;
        nightly ??= startNightlyWork(database, onNightProblem);
        const own = { database, control, processId, clock, signs, nightly, tokens, tokenKeys };
        return { ok: true, open: { ...own, ...keys, ...(workspaceId !== undefined && { workspaceId }) } };
      } catch (error) {
        return { ok: false, problem: problemOf(error, ofControl !== undefined) };
      }
    },
    async giveUp() {
      const left = opening?.then(
        // A row that is still being written is there first, and then taken away.
        (database) => {
          const lastSign = Promise.resolve(announcing)
            .catch(() => {})
            .then(() => Promise.all([signs?.stop(), nightly?.stop()]));
          // One that is still being opened is closed as soon as it is open, and nobody waits for that.
          const control = openingControl?.catch(() => undefined);
          return leave({ database, control, processId }, AbortSignal.timeout(longestFarewell), lastSign);
        },
        () => {}, // It was never open.
      );
      await Promise.race([left, pause(longestFarewell, undefined, { ref: false })]);
    },
  };
}

/** For an app that was asked to stop before its first plugin started. */
export const leaveSoon = (open: OpenedDatabase): Promise<void> =>
  leave(open, AbortSignal.timeout(longestFarewell), stopBeside(open));

/** What goes on beside the requests. */
const stopBeside = ({ signs, nightly }: OpenedDatabase) => Promise.all([signs.stop(), nightly.stop()]);

/** The one of an app with a single customer is there from the first start (RFC 35 rule 6). */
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
  {
    database,
    control,
    processId,
  }: Pick<OpenedDatabase, "database" | "processId"> & {
    readonly control: Database | Promise<Database | undefined> | undefined;
  },
  signal: AbortSignal,
  lastSign: Promise<unknown>,
): Promise<void> {
  if (signal.aborted) {
    return;
  }
  const isOver = new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve());
  });
  const isDone = lastSign
    .then(() => withdraw(database, processId))
    .catch(() => {})
    .then(() =>
      Promise.all([
        database.close(signal),
        Promise.resolve(control).then((other) => (other === database ? undefined : other?.close(signal))),
      ]),
    );
  await Promise.race([isDone, isOver]);
}

function problemOf(error: unknown, hasControl: boolean): OpenProblem {
  const where = ['settings["core"]'];
  if (error instanceof ListElsewhereError) {
    const fix = 'do that, or name the database of another app in "databaseName".';
    return { code: error.code, message: error.message, where, fix };
  }
  if (error instanceof UnknownPlacementError) {
    const fix = 'start a newer release, or name the database of another app in "databaseName".';
    return { code: error.code, message: error.message, where, fix };
  }
  if (!(error instanceof DatabaseError)) {
    throw error;
  }
  const { code, message, cause } = error;
  if (code === "database.unsupported_server") {
    return { code, message, where, fix: 'do that, or name another server in "databaseHost" and "databasePort".' };
  }
  const settings = [
    "databaseHost",
    "databasePort",
    "databaseName",
    ...(hasControl ? ["controlDatabaseName"] : []),
    "databaseUser",
    "databasePassword",
  ];
  return {
    code,
    message: `The database cannot be used now, so no plugin was started.${cause === undefined ? "" : ` The reason has the code ${cause.code}.`}`,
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

  /** Nothing is left to close. Otherwise the timer would keep the process alive. */
  finish(): void {
    clearTimeout(this.#timer);
  }

  #limit(ms: number): void {
    this.#end = Math.min(this.#end, performance.now() + ms);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#over.abort(), Math.max(0, this.#end - performance.now()));
  }

  /** Aborted when nothing is left of it. */
  get over(): AbortSignal {
    return this.#over.signal;
  }

  close(open: OpenedDatabase): Promise<void> {
    return leave(open, this.#over.signal, stopBeside(open));
  }
}
