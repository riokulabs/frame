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
  type KeptDays,
  letHoldAllTexts,
  listFits,
  type MigrationProblem,
  type MonthsWaiting,
  type NightlyWork,
  type NightProblem,
  openDirectory,
  type Plan,
  type ProcessAbout,
  type RenamedControl,
  type SignsOfLife,
  startNightlyWork,
  startSigns,
  tokenKeysOf,
  withdraw,
} from "@unpublished/database";
import { scheduleTimes } from "@unpublished/jobs";
import type { AppDatabase } from "../prepare/prepare.ts";
import { type Companies, companiesOn, onlyCompany } from "./companies.ts";
import { databasesOf } from "./databases.ts";
import type { AppKeys } from "./page-key.ts";

export interface OpenProblem {
  /** What the server or its certificate gave as the reason, such as `28P01` for a wrong password. */
  readonly serverCode?: string;
  readonly code: (DatabaseError | ListElsewhereError | UnknownPlacementError)["code"];
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
/** The database of a running app, and what the app keeps with it. */
export interface OpenedDatabase extends AppKeys, Companies {
  /** With the records, and with everything else of a company. */
  readonly database: Database;
  /**
   * With the list of companies, the keys for tokens, the accounts and the tries that are counted. In an app with one
   * company it is the same as `database`. Nobody waits for one of the two while they hold a connection to the other.
   */
  readonly control: Database;
  readonly ownPlan?: { readonly plan: Plan; readonly signs: Pick<SignsOfLife, "steadyMs"> };
  /** Under which it is known that this process uses the release. */
  readonly processId: string;
  /** They say so again and again, until the database is closed. */
  readonly signs: SignsOfLife;
  /** The time for all that the app decides or saves by one. */
  readonly clock: DatabaseClock;
  /** Makes the months of the history and deletes old repeat keys, until the database is closed. */
  readonly nightly: NightlyWork;
  readonly tokens: TokenStore;
  /** For the seals of tokens and of sign-ins. */
  readonly tokenKeys: TokenKeys;
}
/** The time that the app goes by. */
export type AppClock = Pick<DatabaseClock, "isRight" | "now" | "ready">;
/** What a server needs of it. Without `accountKeys` and `control`, nobody can sign in with a password. */
export interface ServedDatabase
  extends Companies,
    Pick<OpenedDatabase, "database" | "tokens" | "tokenKeys" | "markKeys"> {
  readonly clock: AppClock;
  readonly control?: Database;
  readonly accountKeys?: AppKeys["accountKeys"];
  /** Of the work at fixed times, with the signs that say it. Absent if this process runs no jobs. */
  readonly ownPlan?: OpenedDatabase["ownPlan"];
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
  readonly about?: Omit<ProcessAbout, "plan">;
  readonly plan?: Plan;
  readonly onSignFailure?: (code: string) => void;
  /** Absent: nothing goes out of the history. */
  readonly historyKept?: KeptDays;
  readonly onNightProblem?: (problem: NightProblem | MonthsWaiting) => void;
  readonly onSlowClock?: (tookMs: number) => void;
  readonly onManyConnections?: (found: ConnectionsFound) => void;
  /** The server keeps no names of statements. Called once, also with two databases. */
  readonly onNamesOff?: () => void;
  readonly onDamagedKey?: (id: string) => void;
  readonly onKeysFailure?: (code: string) => void;
  /** At each attempt that gets so far. */
  readonly onRenamedControl?: (names: RenamedControl) => void;
}

/** To open the database, and to say that this release uses it. */
export function attemptsToOpen(
  options: AppDatabase,
  history: History,
  keys: AppKeys,
  {
    about: whatItIs,
    plan,
    historyKept,
    onSignFailure = () => {},
    onNightProblem = () => {},
    onSlowClock = () => {},
    onManyConnections,
    onNamesOff = () => {},
    onDamagedKey = () => {},
    onKeysFailure = () => {},
    onRenamedControl,
  }: OpenWatch = {},
): Attempts {
  const processId = randomUUID();
  const about: ProcessAbout | undefined = whatItIs && { ...whatItIs, ...(plan && { plan: plan.id }) };
  const { ofRecords, ofControl, open, begun } = databasesOf({ ...options, onNamesOff: calledOnce(onNamesOff) });
  let announcing: Promise<void> | undefined;
  let clock: DatabaseClock | undefined;
  let signs: SignsOfLife | undefined;
  let tokenKeys: TokenKeyRing | undefined;
  let nightly: NightlyWork | undefined;
  return {
    async attempt() {
      try {
        const { records: database, control: other } = await open();
        const control = other ?? database;
        announcing = announce(database, history, processId, about, other);
        await announcing;
        // Right behind the sign, and before anything is made: a list that is made here would hide the real one.
        const elsewhere = await listFits(database, ofControl, onRenamedControl);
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
        const companies = await (other === undefined ? makeWorkspace(ofRecords).then(onlyCompany) : companiesOn(other));
        nightly ??= startNightlyWork(database, onNightProblem, historyKept);
        const own = { database, control, processId, clock, signs, nightly, tokens, tokenKeys };
        return { ok: true, open: { ...own, ...keys, ...companies, ...(plan && { ownPlan: { plan, signs } }) } };
      } catch (error) {
        return { ok: false, problem: problemOf(error, history, ofControl !== undefined) };
      }
    },
    async giveUp() {
      const left = begun().records?.then(
        // A row that is still being written is there first, and then taken away.
        (database) => {
          const lastSign = Promise.resolve(announcing)
            .catch(() => {})
            .then(() => Promise.all([signs?.stop(), nightly?.stop()]));
          // Asked only now, because it is opened after the other one. One that is still being opened is closed once it is open.
          const control = begun().control?.catch(() => undefined);
          return leave({ database, control, processId }, AbortSignal.timeout(longestFarewell), lastSign);
        },
        () => {}, // It was never open.
      );
      await Promise.race([left, pause(longestFarewell, undefined, { ref: false })]);
    },
  };
}

function calledOnce(call: () => void): () => void {
  let isCalled = false;
  return () => {
    if (!isCalled) {
      isCalled = true;
      call();
    }
  };
}

/** For an app that was asked to stop before its first plugin started. */
export const leaveSoon = (open: OpenedDatabase): Promise<void> =>
  leave(open, AbortSignal.timeout(longestFarewell), stopBeside(open));

/** What goes on beside the requests. */
const stopBeside = ({ signs, nightly }: OpenedDatabase) => Promise.all([signs.stop(), nightly.stop()]);

/** The one of an app with a single customer is there from the first start (RFC 35 rule 6). */
async function makeWorkspace(options: Omit<AppDatabase, "controlName">): Promise<string> {
  const directory = await openDirectory({ ...options, max: 1 });
  try {
    const id = await makeDefaultWorkspace(directory, "one", scheduleTimes);
    if (id === undefined) {
      throw new TypeError("An app with one workspace has none.");
    }
    letHoldAllTexts(id);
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

/**
 * What MariaDB says of an account without any right in the database, before it looks whether that is there. The account of
 * the app gets its rights with the first `expand`, so that is what is missing, and not the password. PostgreSQL lets it in.
 */
const noRights = "1044";
const withoutRights = ({ finished }: History): MigrationProblem & { readonly serverCode: string } => ({
  code: "migration.not_applied",
  message:
    'The account of the app has no right in this database yet. It gets them with the first migration. If that was done, "databaseName" names another database.',
  serverCode: noRights,
  where: finished.map(({ name }) => ({ file: `migrations/${name}.json` })),
  fix: "Expand the database with the files of this release.",
});

function problemOf(error: unknown, history: History, hasControl: boolean): OpenProblem | MigrationProblem {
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
  if (String(cause?.code) === noRights) {
    return withoutRights(history);
  }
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
    ...(cause?.code !== undefined && { serverCode: String(cause.code) }),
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
