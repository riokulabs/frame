// A running process says regularly that it uses its release, and hears when that release is too old.
import { type AppPool, type Database, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import { DatabaseError, type FormInUse, trackForms, unavailable } from "../transaction/transaction.ts";
import type { DatabaseClock } from "./clock.ts";
import { type ConnectionsFound, connectionsOn } from "./connections.ts";
import { elsewhereIn } from "./control.ts";
import { announceOver, fitsOver, momentIn, type ProcessAbout, type ServerAccess } from "./fits.ts";
import { type FormRange, ownRange } from "./form.ts";
import { readAsApp } from "./journal.ts";

/** In milliseconds. A test makes them shorter. */
export interface SignLimits {
  readonly everyMs: number;
  /** For one sign. It is less than `everyMs`, so there are never two at once. */
  readonly answerMs: number;
  /** After so long without a sign, `contract` may take this process for one that is gone. */
  readonly silentMs: number;
  /** How long a call waits for the sign that has to come first. */
  readonly waitMs: number;
  /** After a sign that failed, no call asks for another one before that. */
  readonly againMs: number;
}
export const usualSignLimits: SignLimits = {
  ...{ everyMs: 15_000, answerMs: 10_000, silentMs: 60_000, waitMs: 2_000, againMs: 1_000 },
};

export interface SignsOfLife {
  /**
   * From now on, each sign also asks whether the release still fits. `onTooOld` is called once, when it does not. After
   * that no call reaches the database until `stop`. A process that gave no sign for a minute asks before its next call.
   */
  checkRelease(onTooOld: (problem: MigrationProblem) => void): void;
  /**
   * For so long this process gave its signs without a gap, up to the last one. 0 after a gap: then it cannot say of another
   * process that it is gone, because in an outage of the database nobody gives a sign.
   */
  readonly steadyMs: number;
  /** When the last sign went out, or the first `announce`, by `performance.now()`. The next one comes 15 seconds later. */
  readonly lastAt: number;
  /** Waits for the sign that is on its way, so that none comes after `withdraw`. */
  stop(): Promise<void>;
}
export interface SignOptions {
  readonly history: History;
  readonly processId: string;
  /** Called once for each outage, with the code of the first error. */
  readonly onFailure: (code: string) => void;
  /** With each sign it hears the time of the database again. */
  readonly clock?: Pick<DatabaseClock, "renew">;
  /** And it reads the keys for tokens again: somebody can have added one, or ended the others. */
  readonly tokenKeys?: { renew(): Promise<void> };
  /** The keys could not be read, although the sign was written. Called once for each time that this lasts. */
  readonly onKeysFailure?: (code: string) => void;
  readonly about?: ProcessAbout;
  /** The database with the list of companies, if it is another one. No call reaches it either once the release is too old. */
  readonly control?: Database;
  /** It has transactions that nobody counts here, so it never says that all have ended. `contract` waits until its row is gone. */
  readonly neverSettles?: boolean;
  /** All processes together may open more connections than the database allows. Called once, and again if it gets worse. */
  readonly onManyConnections?: (found: ConnectionsFound) => void;
}

/** Call it after the first `announce`. The signs use a connection of their own, and do not keep the program alive. */
export const startSigns = (
  database: Database,
  options: SignOptions,
  limits: SignLimits = usualSignLimits,
  range = ownRange,
): SignsOfLife => new Signs(database, options, limits, range);

/** Counts on while somebody changes the clock, and also when the computer slept. */
class Elapsed {
  readonly #counter = performance.now();
  readonly #clock = Date.now();

  get milliseconds(): number {
    return Math.max(performance.now() - this.#counter, Date.now() - this.#clock);
  }
}

/** Waiting does not help against these. */
const endsProcess: ReadonlySet<string> = new Set([
  ...["migration.release_too_old", "migration.unknown_version"],
  "workspace.list_elsewhere",
]);

const codeOf = (error: unknown): string => (error instanceof DatabaseError ? error.code : "system.unexpected");

class Signs implements SignsOfLife {
  readonly #pool: AppPool;
  readonly #control: AppPool | undefined;
  readonly #engine: Database["engine"];
  readonly #options: SignOptions;
  readonly #limits: SignLimits;
  readonly #range: FormRange;
  /** Of each database. */
  readonly #forms: readonly FormInUse[];
  /** The looks at the open transactions, the oldest first, each with a time from before it. */
  #looks: { readonly at: string; readonly haveEnded: () => boolean }[] = [];
  #settledAt: string | undefined;
  readonly #timer: NodeJS.Timeout;
  lastAt = performance.now();
  #sinceSign = new Elapsed();
  /** The first and the last sign without a gap between them, by a counter that nobody can set. */
  #steady = { from: performance.now(), to: performance.now() };
  #sinceFailure: Elapsed | undefined;
  #running: Promise<void> | undefined;
  #onTooOld: ((problem: MigrationProblem) => void) | undefined;
  #isTooOld = false;
  #hasKeys = true;
  /** So many connections were told. */
  #told = 0;

  constructor(database: Database, options: SignOptions, limits: SignLimits, range: FormRange) {
    this.#pool = poolOf(database);
    this.#control = options.control && poolOf(options.control);
    this.#engine = database.engine;
    this.#options = options;
    this.#limits = limits;
    this.#range = range;
    const isSilent = () => this.#sinceSign.milliseconds >= limits.silentMs;
    this.#forms = [this.#pool, this.#control].flatMap((pool) =>
      pool === undefined ? [] : [trackForms(pool, range.own, isSilent)],
    );
    this.#timer = setInterval(() => {
      this.lastAt = performance.now();
      this.#sign().catch(() => {}); // `onFailure` has it.
    }, limits.everyMs).unref();
  }

  checkRelease(onTooOld: (problem: MigrationProblem) => void): void {
    this.#onTooOld = onTooOld;
    const check = () => {
      if (this.#isTooOld) {
        return Promise.reject(unavailable());
      }
      return this.#sinceSign.milliseconds < this.#limits.silentMs ? undefined : this.#signFirst();
    };
    this.#pool.checkBeforeUse(check);
    this.#control?.checkBeforeUse(check);
  }

  get steadyMs(): number {
    return this.#hasGap ? 0 : this.#steady.to - this.#steady.from;
  }

  /** Two signs in a row are missing. */
  get #hasGap(): boolean {
    return this.#sinceSign.milliseconds > 2 * this.#limits.everyMs;
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#pool.checkBeforeUse(undefined);
    this.#control?.checkBeforeUse(undefined);
    await this.#running?.catch(() => {});
  }

  #sign(): Promise<void> {
    this.#running ??= this.#signOnce().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #signOnce(): Promise<void> {
    const began = new Elapsed();
    const giveUp = new AbortController();
    const limit = setTimeout(() => giveUp.abort(unavailable()), this.#limits.answerMs).unref();
    const beside: ServerAccess = {
      engine: this.#engine,
      pool: { use: (run) => this.#pool.useBeside(run, giveUp.signal) },
    };
    const { history, processId, onFailure, clock, about } = this.#options;
    const connections = this.#pool.mostConnections + (this.#control?.mostConnections ?? 0);
    try {
      if (this.#options.neverSettles !== true) {
        await this.#look(beside);
      }
      const upTo = { own: this.#range.own, settledAt: this.#settledAt };
      await announceOver(beside, history, processId, about && { ...about, connections }, upTo);
      const problem =
        this.#onTooOld && ((await this.#elsewhere(beside)) ?? (await fitsOver(beside, history, this.#range)));
      if (problem !== undefined && endsProcess.has(problem.code) && !this.#isTooOld) {
        this.#isTooOld = true;
        this.#onTooOld?.(problem);
      }
      const now = performance.now();
      this.#steady = { from: this.#hasGap ? now : this.#steady.from, to: now };
      this.#sinceSign = began;
      this.#sinceFailure = undefined;
      await clock?.renew().catch(() => {}); // Then the last answer goes on.
      await this.#renewKeys();
      await this.#countConnections(beside).catch(() => {}); // Nothing depends on it.
    } catch (error) {
      const isFirst = this.#sinceFailure === undefined;
      this.#sinceFailure = new Elapsed();
      if (isFirst) {
        onFailure(codeOf(error));
      }
      throw error;
    } finally {
      clearTimeout(limit);
    }
  }

  /**
   * The time first, and only then the look. The other way round, a transaction that began in between could still save in an older form
   * although this process had said that all of them have ended.
   */
  async #look({ pool, engine }: ServerAccess): Promise<void> {
    const at = await readAsApp(pool, engine, (query) => momentIn(query, engine));
    const each = this.#forms.map((forms) => forms.look());
    this.#looks.push({ at, haveEnded: () => each.every((haveEnded) => haveEnded()) });
    const last = this.#looks.findLastIndex(({ haveEnded }) => haveEnded());
    this.#settledAt = this.#looks[last]?.at ?? this.#settledAt;
    this.#looks = this.#looks.slice(last + 1);
  }

  /**
   * While this process was silent, the list of companies can have gone to a control database. An app that uses one has it
   * there anyway.
   */
  async #elsewhere({ pool }: ServerAccess): Promise<MigrationProblem | undefined> {
    if (this.#control !== undefined) {
      return undefined;
    }
    return readAsApp(pool, this.#engine, (query) => elsewhereIn(query, this.#engine));
  }

  /** The keys know themselves how old they are. */
  async #renewKeys(): Promise<void> {
    const { tokenKeys, onKeysFailure } = this.#options;
    try {
      await tokenKeys?.renew();
      this.#hasKeys = true;
    } catch (error) {
      if (this.#hasKeys) {
        this.#hasKeys = false;
        onKeysFailure?.(codeOf(error));
      }
    }
  }

  async #countConnections(server: ServerAccess): Promise<void> {
    const { onManyConnections } = this.#options;
    if (onManyConnections === undefined) {
      return;
    }
    const found = await connectionsOn(server);
    if (found.together <= found.allowed) {
      this.#told = 0;
    } else if (found.together > this.#told) {
      this.#told = found.together;
      onManyConnections(found);
    }
  }

  /** What this release uses may be gone since the last sign, so nobody reads or writes before the next one. */
  async #signFirst(): Promise<void> {
    const { againMs, waitMs } = this.#limits;
    if (this.#running === undefined && (this.#sinceFailure?.milliseconds ?? againMs) < againMs) {
      throw unavailable();
    }
    const late = Promise.withResolvers<never>();
    const limit = setTimeout(() => late.reject(unavailable()), waitMs);
    try {
      await Promise.race([this.#sign(), late.promise]);
    } catch {
      throw unavailable();
    } finally {
      clearTimeout(limit);
    }
    if (this.#isTooOld) {
      throw unavailable();
    }
  }
}
