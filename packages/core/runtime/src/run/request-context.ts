// To which request a rejected promise belongs that nobody waits for (RFC 11 rules 48 to 54). An `async` function of the app
// that asks for something gives a promise of its own, so nothing that the framework gives out could catch it.
import { AsyncLocalStorage } from "node:async_hooks";
import type { About } from "../observe/observe.ts";

export interface RequestNames {
  readonly action?: string;
  /** A before hook of the action. */
  readonly hook?: string;
  readonly plugin?: string;
  readonly job?: string;
  /** As the log names it. */
  readonly route?: string;
}
export interface NotAwaited extends RequestNames {
  /** The number of the request. */
  readonly request: string;
  readonly error: unknown;
}

/** Where in a request code runs. Each try of an action is a moment of its own. */
interface Moment {
  readonly request: RequestOfApp;
  names: RequestNames;
  /**
   * How many promises were rejected here that nobody handles. It decides whether an action is saved, so the log changes
   * nothing of it: if the caller leaves, the entries are written early.
   */
  unhandled: number;
}
interface Rejected {
  readonly moment: Moment;
  readonly error: unknown;
  /** The event loop has turned once since, so an `await` that comes a little late was there. */
  isRipe: boolean;
}

const moments = new AsyncLocalStorage<Moment>();
/** Node.js says that a promise is handled after all wherever that happens, so not always in its request. */
const momentOf = new WeakMap<Promise<unknown>, Moment>();
const mostEntries = 10;
const pauseMs = 60_000; // Between two entries after these.

/** What belongs to one request. */
interface Ending {
  end(): Promise<void>;
}

class RequestOfApp {
  readonly #report: (entry: NotAwaited) => void;
  /** What the log has not got yet. */
  readonly #rejected = new Map<Promise<unknown>, Rejected>();
  readonly #running: RunningIn;
  /** What `perRequest` made for it. */
  readonly made = new Set<Ending>();
  /** In which company it is, and who asked, for the log. */
  whose: { readonly workspace?: string; readonly caller?: string } = {};
  /** Of the route that took it, or the plugin. */
  takenBy: Pick<RequestNames, "route" | "plugin"> = {};
  /** The log has an entry that says why it failed. */
  isTold = false;
  #isOver = false;
  #entries = 0;
  #lastEntry = 0;

  constructor(running: RunningIn, report: (entry: NotAwaited) => void) {
    this.#running = running;
    this.#report = report;
  }

  get number(): string {
    return this.#running.number;
  }

  get run(): string | undefined {
    return this.#running.run;
  }

  get signal(): AbortSignal {
    return this.#running.signal;
  }

  add(promise: Promise<unknown>, moment: Moment, error: unknown): void {
    const rejected: Rejected = { moment, error, isRipe: false };
    this.#rejected.set(promise, rejected);
    setImmediate(() => {
      rejected.isRipe = true;
      this.#tell();
    });
  }

  handled(promise: Promise<unknown>): void {
    this.#rejected.delete(promise);
  }

  /** Its code has ended, or nobody waits for its answer any more. */
  readonly over = (): void => {
    if (this.#rejected.size === 0) {
      this.#isOver = true; // One that is rejected from now on is looked at once the event loop has turned.
      return;
    }
    // Node.js says that a promise is handled only after all that follows from it has run, up to this call.
    setImmediate(() => {
      this.#isOver = true;
      this.#tell();
    });
  };

  #tell(): void {
    if (!this.#isOver) {
      return; // Until then, the code can still wait for it.
    }
    for (const [promise, { moment, error, isRipe }] of this.#rejected) {
      if (isRipe) {
        this.#rejected.delete(promise);
        this.#write({ request: this.#running.number, ...moment.names, error });
      }
    }
  }

  #write(entry: NotAwaited): void {
    const now = performance.now();
    if (this.#entries < mostEntries || now - this.#lastEntry >= pauseMs) {
      this.#entries += 1;
      this.#lastEntry = now;
      this.#report(entry);
    }
  }
}

export interface RunningIn {
  readonly number: string;
  /** For a job: that of this try. */
  readonly run?: string;
  /** Aborted when nobody waits for the answer any more. Reading it makes it, so that is left to whoever needs one. */
  readonly signal: AbortSignal;
  /** Called at that moment. */
  onLeft(listener: () => void): void;
}

/** Runs all code for a request. `report` hears of each promise that nobody waited for, once that is certain. */
export async function inRequest<T>(
  running: RunningIn,
  report: (entry: NotAwaited) => void,
  run: () => Promise<T>,
): Promise<T> {
  const request = new RequestOfApp(running, report);
  running.onLeft(request.over);
  try {
    return await moments.run({ request, names: {}, unhandled: 0 }, run);
  } finally {
    request.over();
    // The answer is sent. Until this is done the request still counts as running, so an app that closes waits for it.
    await Promise.all([...request.made].map((made) => made.end()));
  }
}

export const isInRequest = (): boolean => moments.getStore() !== undefined;

/** The number of the request in which this is called, for the log and for the jobs that it causes. */
export const requestNumber = (): string | undefined => moments.getStore()?.request.number;

/** Gives the one of the request in which it is called. It is made at the first call, and ends with the request. */
export function perRequest<T extends Ending>(make: (signal: AbortSignal) => T): () => T {
  const own = new WeakMap<RequestOfApp, T>();
  return () => {
    const request = moments.getStore()?.request;
    if (request === undefined) {
      throw new TypeError("This belongs to a request, and none is running here.");
    }
    let made = own.get(request);
    if (made === undefined) {
      made = make(request.signal);
      own.set(request, made);
      request.made.add(made);
    }
    return made;
  };
}

/** The log has an entry with its number that says why it failed. */
export function noteTold(): void {
  const request = moments.getStore()?.request;
  if (request !== undefined) {
    request.isTold = true;
  }
}

/** Whose code ran last for it. Nothing, if the log says already why it failed. */
export function namesIfUntold(): RequestNames | undefined {
  const moment = moments.getStore();
  return moment?.request.isTold ? undefined : moment?.names;
}

/** For the log: in which company this request is, and who asked. Nothing may be decided by it. */
export function nameCaller(workspace: string, caller: string): void {
  const request = moments.getStore()?.request;
  if (request !== undefined) {
    request.whose = { workspace, caller };
  }
}

/** For an entry about the whole request that runs now, also if it is written from elsewhere. */
export function aboutRequest(): () => RequestOfApp["whose"] & RequestOfApp["takenBy"] & { readonly request?: string } {
  const request = moments.getStore()?.request;
  return () => (request === undefined ? {} : { ...request.whose, ...request.takenBy, request: request.number });
}

/** For an entry of the log that is written here. Nothing of it outside of a request. */
export function momentForLog(): RequestNames & RequestOfApp["whose"] & Pick<About, "request" | "run"> {
  const moment = moments.getStore();
  if (moment === undefined) {
    return {};
  }
  const { whose, number, run } = moment.request;
  return { ...moment.names, ...whose, request: number, ...(run !== undefined && { run }) };
}

/** For the log: whose code runs from here on. */
export function nameRequest(names: RequestNames): void {
  const moment = moments.getStore();
  if (moment !== undefined) {
    moment.names = names;
    const { route, plugin } = names;
    const { takenBy } = moment.request;
    // Later, code of others can run in it, such as a hook of a plugin.
    if (route !== undefined) {
      moment.request.takenBy = { route, ...(plugin !== undefined && { plugin }) };
    } else if (plugin !== undefined && takenBy.route === undefined && takenBy.plugin === undefined) {
      moment.request.takenBy = { plugin };
    }
  }
}

/**
 * Runs code whose forgotten promises count for themselves, such as a try of an action. `isClean` says whether every promise
 * that was rejected in it so far is handled. Outside of a request nobody listens to them, so there it says yes.
 */
export function inOwnContext<T>(names: RequestNames, run: (isClean: () => boolean) => T): T {
  const outer = moments.getStore();
  if (outer === undefined) {
    return run(() => true);
  }
  const moment: Moment = { request: outer.request, names, unhandled: 0 };
  return moments.run(moment, run, () => moment.unhandled === 0);
}

/** For what is made once for all requests. */
export const outsideRequests = <T>(run: () => T): T => moments.exit(run);

/** For the listener of `unhandledRejection`. `false`: it belongs to no request of this copy of the framework. */
export function takeRejected(error: unknown, promise: Promise<unknown>): boolean {
  const moment = moments.getStore();
  if (moment === undefined) {
    return false;
  }
  // The app and a program around it can both listen, and each promise counts once.
  if (!momentOf.has(promise)) {
    momentOf.set(promise, moment);
    moment.unhandled += 1;
    moment.request.add(promise, moment, error);
  }
  return true;
}

/** For the listener of `rejectionHandled`. */
export function takeHandled(promise: Promise<unknown>): void {
  const moment = momentOf.get(promise);
  if (moment !== undefined) {
    momentOf.delete(promise);
    moment.unhandled -= 1;
    moment.request.handled(promise);
  }
}
