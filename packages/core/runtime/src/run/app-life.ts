// One app, from its folder until nothing of it is left. It knows nothing of the process that it runs in: whoever has it
// decides about signals, about the end of the process, and about what is written.
import { hostname } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { type AppMode, type AppRun, type RunProblem, safeValue, type Telemetry } from "@unpublished/contracts";
import type { RenamedControl } from "@unpublished/database";
import type { HttpServer, ListenProblem, RequestFrom } from "@unpublished/http";
import { endedProcess, startApp } from "@unpublished/kernel";
import { loadTelemetry } from "../observe/observe.ts";
import { keptDaysIn } from "../open/open.ts";
import { type PreparedApp, prepareApp } from "../prepare/prepare.ts";
import type { ProcessState } from "../processes/processes.ts";
import { openStateSocket, type StateSocket, usualStateOptions, type WatchedState, watchState } from "../state/state.ts";
import { AppNumbers } from "./numbers.ts";
import { attemptsToOpen, leaveSoon, type Opened, type OpenedDatabase, StopTime } from "./open.ts";
import { appKeysOf } from "./page-key.ts";
import { releaseOf } from "./release.ts";
import type { LifeProblem, Warning } from "./report.ts";
import type { Reporter } from "./reporter.ts";
import { outsideRequests } from "./request-context.ts";
import { planOf } from "./schedules.ts";
import { type AppServer, type ServeOptions, serve, type WhoAsks } from "./serve.ts";
import { AppTraces, tracesReport } from "./traces.ts";
import { writeTypesAtStart } from "./types-at-start.ts";
import { waitUntilOpen } from "./wait.ts";

export interface LifeOptions {
  readonly reporterFor: (prepared: PreparedApp) => Reporter | Promise<Reporter>;
  /** Then the app answers that it is not ready while its plugins start. Otherwise nobody reaches it before `listen`. */
  readonly listensFirst: boolean;
  /** Whether `state` can ask it, while it runs. */
  readonly tellsState?: boolean;
  /** Which process it is, if one start runs several. */
  readonly process?: number | undefined;
  /** Called when the app begins to wait for its database, and when that is over. */
  readonly onState?: (state: ProcessState) => void;
  /** Only for tests: who asks without the cookie of a sign-in. */
  readonly whoAsks?: WhoAsks | undefined;
  /** For an app that takes the place of another one, or that somebody works on at this moment. */
  readonly follows?: Pick<Follows, "link" | "waits" | "closed"> | undefined;
}

/** For whoever starts an app again after each change, and lets the old one answer until the new one is ready. */
export interface Follows {
  readonly link: NonNullable<ServeOptions["link"]>;
  /** Called each time that the app waits for its database for another reason. */
  waits(): void;
  /** Called when only the port is missing. The app listens once this is fulfilled. */
  mayListen(): Promise<void>;
  /** Called when the app listens. It takes jobs once this is fulfilled, when nothing of the app before is left. */
  mayWork(): Promise<void>;
  /** Called at a stop, once the port is free for the next app. */
  closed(): void;
  /**
   * Called when the app ends before it listens, with the codes of its problems, and with those in the first error that nobody
   * caught, such as `EADDRINUSE`. `true`: it says nothing of them.
   */
  failed(codes: readonly string[], uncaught: readonly string[]): boolean;
}

/** For what was measured and is not sent yet, at the end of the process. */
const longestToSendMs = 1_000;

/** Somebody who waits for a command of theirs sees at once that it helped. In milliseconds. */
const longestPauseBesidePerson = 2_000;

export type StartOutcome =
  | { readonly state: "running" }
  /** Somebody asked for a stop before it was running, and nothing is left of it. */
  | { readonly state: "stopped" }
  | { readonly state: "failed"; readonly problems: readonly LifeProblem[]; readonly warnings: readonly Warning[] };

const failed = (problems: readonly LifeProblem[], warnings: readonly Warning[] = []): StartOutcome => ({
  state: "failed",
  problems,
  warnings,
});

const renamedControl = ({ before, now }: RenamedControl): Warning => ({
  ...{ code: "workspace.control_renamed", plugins: [], where: ['settings["core"]["controlDatabaseName"]'] },
  message: `The list of workspaces went to the control database ${safeValue(before)}, and this one is called ${safeValue(now)}.`,
  fix: "nothing, if it was renamed. If it is a copy, it has the accounts and passwords of the day on which it was made: name the real one.",
});

interface Telling {
  readonly watched: WatchedState;
  readonly socket: StateSocket | undefined;
}

let lastLoading: Promise<unknown> = Promise.resolve();
/**
 * The loader finds out whose code threw by what is loading at that moment, and it can do that for one app at a time only.
 */
function loadInTurn(folder: string): ReturnType<typeof prepareApp> {
  const loading = lastLoading.then(() => prepareApp(folder));
  lastLoading = loading.catch(() => undefined);
  return loading;
}

export class AppLife {
  readonly #folder: string;
  readonly #options: LifeOptions;
  readonly #stopTime = new StopTime();
  /** Aborted by a stop that comes before the first plugin starts. */
  readonly #noStart = new AbortController();
  /** Somebody asked for a stop after the first plugin was started, or it was necessary. */
  #isStopping = false;
  #tooOld: LifeProblem | undefined;
  /** The app began a stop, and nobody else asked for one yet. */
  #stopsByItself = false;
  #usesDatabase = false;
  #hasRun = false;
  #mode: AppMode | undefined;
  #hasWaited = false;
  #reporter: Reporter | undefined;
  /** Absent if nobody has set an address for them. */
  #numbers: AppNumbers | undefined;
  #traces: AppTraces | undefined;
  #telemetry: Telemetry | undefined;
  #database: OpenedDatabase | undefined;
  #server: AppServer | undefined;
  #run: AppRun | undefined;
  /** From the moment that the app runs. */
  #telling: Promise<Telling> | undefined;
  #finished: Promise<readonly LifeProblem[]> | undefined;

  constructor(folder: string, options: LifeOptions) {
    this.#folder = folder;
    this.#options = options;
  }

  /** Call it once. Whatever it gives but "running", and also when it throws, nothing is open any more. */
  async start(): Promise<StartOutcome> {
    try {
      const outcome = await outsideRequests(() => this.#startAll()); // Code of another app may be the one that asks.
      if (outcome.state !== "running") {
        await Promise.all([this.#closeTelemetry(), this.#reporter?.end()]);
      }
      return outcome;
    } catch (error) {
      await this.#leave();
      throw error;
    }
  }

  async #startAll(): Promise<StartOutcome> {
    const prepared = await loadInTurn(this.#folder);
    const warnings = await writeTypesAtStart(this.#folder, prepared.ok ? prepared.value.app.mode : prepared.mode);
    this.#mode = (prepared.ok ? prepared.value.app.mode : prepared.mode)?.mode;
    if (!prepared.ok) {
      return failed(prepared.problems, [...(prepared.warnings ?? []), ...warnings]);
    }
    const reporter = await this.#options.reporterFor(prepared.value);
    this.#reporter = reporter;
    reporter.warnings([...warnings, ...prepared.value.notes]);
    reporter.restingHooks(prepared.value.resting);
    const { app } = prepared.value;
    reporter.warnings(app.telemetry?.warnings ?? []);
    const { release } = await releaseOf(this.#folder, app.mode.mode);
    const numbers = new AppNumbers(prepared.value, reporter);
    const found = await loadTelemetry(app, {
      release,
      numbers: { kinds: numbers.kinds, onSent: (isSent) => numbers.onSent(isSent) },
      traces: { onSent: tracesReport(reporter) },
    });
    if (!found.ok) {
      return failed([found.problem]);
    }
    if (found.telemetry !== undefined) {
      this.#measureFor(found.telemetry, numbers, prepared.value);
    }
    const opened = await this.#openDatabase(prepared.value, reporter);
    if (opened?.ok === false) {
      return failed([opened.problem]);
    }
    this.#database = opened?.open;
    if (this.#database !== undefined) {
      this.#numbers?.opened(this.#database.database);
    }
    if (!this.#isStopped) {
      const problem = await this.#serve(prepared.value, reporter);
      if (problem !== undefined) {
        this.#stopTime.begin();
        await this.#leave();
        return failed([problem]);
      }
    }
    if (this.#isStopped) {
      await Promise.all([this.#database && leaveSoon(this.#database), reporter.end()]);
      this.#server?.end();
      return { state: "stopped" };
    }
    return this.#startPlugins(prepared.value, reporter);
  }

  get #isStopped(): boolean {
    return this.#noStart.signal.aborted;
  }

  /** Waits until the database is ready. Gives nothing for an app that has none, and after a stop. */
  async #openDatabase(prepared: PreparedApp, reporter: Reporter): Promise<Opened | undefined> {
    const { app, database, history } = prepared;
    if (database === undefined) {
      return undefined;
    }
    this.#usesDatabase = true;
    // Once, before the app waits: a key that cannot be kept would be another one, with another warning, at each attempt.
    const { keys, warning } = await appKeysOf(this.#folder, app);
    reporter.warnings(warning === undefined ? [] : [warning]);
    const { release } = await releaseOf(this.#folder, app.mode.mode); // The reporter has told what is missing there.
    let renamed: RenamedControl | undefined;
    const attempts = attemptsToOpen({ ...database, watch: this.#numbers }, history, keys, {
      about: { release, role: "web", name: hostname(), number: this.#options.process },
      ...(app.core.get<number>("jobPlaces") > 0 && { plan: planOf(prepared, release) }),
      historyKept: keptDaysIn(prepared),
      onSignFailure: (code) => reporter.signFailure(code),
      onNightProblem: (problem) => reporter.nightProblem(problem),
      onSlowClock: (tookMs) => reporter.slowClock(tookMs),
      onManyConnections: (found) => reporter.manyConnections(found),
      onNamesOff: () => reporter.namesOff(),
      onDamagedKey: (id) => reporter.damagedKey(id),
      onKeysFailure: (code) => reporter.keysFailure(code),
      onRenamedControl: (names) => {
        renamed = names; // Told once, however often the app tries.
      },
    });
    const { follows, onState } = this.#options;
    const { signal } = this.#noStart;
    const say = (problem: Parameters<Reporter["waiting"]>[0], seconds: number) => {
      this.#hasWaited = true;
      reporter.waiting(problem, seconds);
      follows?.waits();
      onState?.("waiting");
    };
    const pauseShortly = (milliseconds: number) =>
      pause(Math.min(milliseconds, longestPauseBesidePerson), undefined, { signal }).catch(() => undefined);
    const opened = await waitUntilOpen(attempts, say, signal, follows && pauseShortly);
    onState?.("starting");
    reporter.warnings(renamed === undefined ? [] : [renamedControl(renamed)]);
    return opened;
  }

  async #serve(prepared: PreparedApp, reporter: Reporter): Promise<ListenProblem | undefined> {
    await reporter.openLog(this.#database?.database);
    const { whoAsks, follows } = this.#options;
    this.#server = serve(prepared, this.#database, reporter, {
      jobs: reporter,
      ...(this.#numbers && { numbers: this.#numbers }),
      ...(this.#traces && { traces: this.#traces }),
      ...(whoAsks && { whoAsks: () => whoAsks }),
      ...(follows && { link: follows.link, onClosed: () => follows.closed() }),
    });
    return this.#options.listensFirst ? this.listen() : undefined;
  }

  async #startPlugins(prepared: PreparedApp, reporter: Reporter): Promise<StartOutcome> {
    const { app } = prepared;
    const { server } = this.#started();
    // Jobs have the same time as requests, and the plugins stop after both: a job can use every one of them.
    this.#run = startApp(app, {}, async (how) => {
      await Promise.all([server.stop(how), this.#server?.worker?.stop(how)]);
    });
    this.#database?.signs.checkRelease((problem) => this.#stopTooOld(problem, reporter));
    if (await this.#run.running) {
      if (this.#options.follows === undefined) {
        this.startJobs(); // Their code may use every plugin.
      }
      server.running();
      if (this.#options.tellsState && !this.#isStopping) {
        this.#telling = this.#tellState(prepared, reporter);
        await this.#telling; // Whoever reads that the app runs can ask for its state.
      }
      reporter.running(server);
      this.#hasRun = true;
      return { state: "running" };
    }
    this.#stopTime.begin();
    const problems = await this.finish();
    return problems.length === 0 ? { state: "stopped" } : failed(problems);
  }

  async #tellState({ app, history }: PreparedApp, reporter: Reporter): Promise<Telling> {
    const { release } = await releaseOf(this.#folder, app.mode.mode);
    const open = this.#database;
    const databases = open && {
      ...{ database: open.database, history },
      ...(open.control !== open.database && { control: open.control }),
    };
    const watched = watchState(
      { release, ...(databases && { databases }), log: { state: () => reporter.logState() } },
      { ...usualStateOptions, ...(open && { lastSign: () => open.signs.lastAt }) },
    );
    const socket = await openStateSocket(this.#folder, watched.ask);
    if (socket === undefined) {
      reporter.noStateSocket();
    }
    return { watched, socket };
  }

  /** The database was changed for a newer release while this one was running, or its list of companies has moved. */
  #stopTooOld(problem: LifeProblem, reporter: Reporter): void {
    if (this.#isStopping) {
      return;
    }
    this.#tooOld = problem;
    reporter.mustStop(problem);
    this.stop();
    this.#stopsByItself = true;
    this.finish().catch(() => {}); // Whoever closes the app hears it.
  }

  #started(): { readonly server: HttpServer; readonly reporter: Reporter } {
    if (this.#server === undefined || this.#reporter === undefined) {
      throw new TypeError("The app has no server before it is started.");
    }
    return { server: this.#server.server, reporter: this.#reporter };
  }

  fetch(request: Request, from: RequestFrom): Promise<Response> {
    const { server, reporter } = this.#started();
    reporter.answering(server);
    return server.fetch(request, from);
  }

  answer(...given: Parameters<HttpServer["listener"]>): void {
    const { server, reporter } = this.#started();
    reporter.answering(server);
    server.listener(...given);
  }

  /** Gives the problem if it cannot. */
  async listen(): Promise<ListenProblem | undefined> {
    const { server, reporter } = this.#started();
    const problem = await server.listen();
    if (problem === undefined) {
      reporter.listening(server);
    }
    return problem;
  }

  /** Call it once, when the plugins have started. */
  startJobs(): void {
    if (!this.#isStopping) {
      this.#server?.worker?.start();
    }
  }

  /**
   * Asks for a stop. Each further call makes it faster. `false`: nothing was begun that has to be stopped, or somebody asked
   * before while the app waited for its database.
   */
  stop(): boolean {
    if (this.#run !== undefined) {
      if (this.#hasRun && !this.#isStopping) {
        this.#reporter?.stopping(this.#server?.server.requests ?? 0);
      }
      this.#isStopping = true;
      if (this.#stopsByItself) {
        this.#stopsByItself = false; // The first who asks does not hurry a stop that runs already.
        return true;
      }
      this.#run.stop();
      this.#stopTime.ask();
      return true;
    }
    const isFirst = !this.#isStopped;
    this.#noStart.abort();
    return isFirst && this.#usesDatabase;
  }

  /** After an error that nobody caught. `false`: no plugin was started yet, so there is nothing that could stop. */
  fail(error: unknown): boolean {
    this.#run?.fail(error);
    if (this.#run !== undefined) {
      this.#isStopping = true;
      this.#stopTime.fail();
    }
    return this.#run !== undefined;
  }

  /** Whether somebody heard that it runs or waits, so that its end is news too. */
  get wasSeen(): boolean {
    return this.#hasRun || this.#hasWaited;
  }

  /** Undefined if the settings of the app could not be read. */
  get mode(): AppMode | undefined {
    return this.#mode;
  }

  /** What to say when something else ended the process. */
  endedFromOutside(): readonly RunProblem[] {
    return this.#run === undefined ? [endedProcess()] : this.#run.endedFromOutside();
  }

  /** Waits until somebody has asked for a stop and everything is closed. Gives what went wrong. */
  finish(): Promise<readonly LifeProblem[]> {
    this.#finished ??= (async () => {
      const ofRun = (await this.#run?.ended) ?? [];
      await this.#server?.worker?.stop("now"); // Nothing runs any more, unless its time was over. It uses services and the database.
      // After the requests and the plugins, and before the database: an action that uses one may still be saving.
      const ofServices = (await this.#server?.closeServices(this.#stopTime.over)) ?? [];
      const problems = [...ofRun, ...ofServices];
      await this.#leave();
      return this.#tooOld === undefined ? problems : [this.#tooOld, ...problems];
    })();
    return this.#finished;
  }

  /** Each of the two goes somewhere by itself, or nowhere. */
  #measureFor(telemetry: Telemetry, numbers: AppNumbers, prepared: PreparedApp): void {
    const { wants } = telemetry;
    this.#telemetry = telemetry;
    if (wants.numbers) {
      numbers.begin(telemetry);
      this.#numbers = numbers;
    }
    if (wants.traces !== "none") {
      const share = wants.traces === "all" ? 1 : (prepared.app.telemetry?.traces?.share ?? 0);
      this.#traces = new AppTraces((ended) => telemetry.trace(ended), prepared, share);
    }
  }

  /** Sends what is left. A second call has nothing to do. */
  async #closeTelemetry(): Promise<void> {
    this.#numbers?.stop();
    const telemetry = this.#telemetry;
    this.#telemetry = undefined;
    await telemetry?.close(longestToSendMs);
  }

  async #leave(): Promise<void> {
    this.#server?.end();
    await this.#server?.stopLive();
    const telling = await this.#telling?.catch(() => undefined);
    await telling?.socket?.close();
    await telling?.watched.stop(); // Before the database is closed.
    await (this.#database && this.#stopTime.close(this.#database));
    this.#stopTime.finish();
    await Promise.all([this.#closeTelemetry(), this.#reporter?.end()]);
  }
}
