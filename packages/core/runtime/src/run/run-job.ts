// Runs the jobs of a started app: for whom, with which records, and what the code of a job gets.
import { createHash } from "node:crypto";
import type { Asker } from "@unpublished/access";
import {
  HiddenFromJob,
  JobForNobody,
  type JobStarts,
  jobHasRole,
  jobInputChecker,
  type Runner,
} from "@unpublished/actions";
import { type AppServices, type Json, type Rounds, roundingBy, untilCanEnds } from "@unpublished/contracts";
import { type BearersIn, DataError, secretCounts } from "@unpublished/data";
import { type Due, dueIn, jobStoreOf, scheduleStoreOf, standIn, type TakenJob, withPlace } from "@unpublished/database";
import { type LinkSettings, linksFor } from "@unpublished/http";
import {
  type EndedTry,
  type FailedTry,
  JobEnded,
  NotYetPossible,
  type SaveEnd,
  Worker,
  type WorkerOptions,
} from "@unpublished/jobs";
import { linkToWith, readingWith } from "@unpublished/routes";
import type { ShownError } from "../observe/observe.ts";
import { contextsOf } from "../open/open.ts";
import type { AppJob, PreparedApp } from "../prepare/prepare.ts";
import { runChangeOfJob } from "./change-of-job.ts";
import { GivenUp, type GivenUpWith, giveUpIn } from "./give-up.ts";
import { loggedCaller } from "./logged-caller.ts";
import type { AppNumbers } from "./numbers.ts";
import { namingWrites } from "./only-reads.ts";
import type { ServedDatabase } from "./open.ts";
import { inRequest, type NotAwaited, nameCaller, nameRequest } from "./request-context.ts";
import { type RequestRecords, readingAs, recordsOn, rightsOfBearers } from "./routes.ts";
import { scheduleWork } from "./schedules.ts";
import type { AppTraces } from "./traces.ts";

/** Who hears what goes wrong with jobs. */
export interface JobReporter {
  /** `given`: what the code said when it gave up. */
  failedTry(failed: Omit<FailedTry, "error"> & { readonly error?: ShownError; readonly given?: GivenUpWith }): void;
  /** Each try, for the window of a developer. `run` is its own number. */
  endedTry(ended: Omit<EndedTry, "id" | "token"> & { readonly run: string }): void;
  /** Jobs with this name wait in the table, and this release has none. Called once for each name. */
  unknownJob(name: string): void;
  /** So many jobs of this name still ran when the time of a stop was over. */
  jobsBrokenOff(name: string, count: number): void;
  /** The database does not answer the worker. Called once for each outage. */
  jobsNotTaken(error: ShownError): void;
}
export interface JobOptions {
  /** For the jobs with `writes`. */
  readonly runner: Pick<Runner, "runRoute" | "startsOf">;
  readonly services: AppServices;
  readonly show: (error: unknown) => ShownError;
  readonly reporter: JobReporter;
  readonly notAwaited: (entry: NotAwaited) => void;
  readonly links: LinkSettings;
}

/**
 * The number of one run, the same in all entries of it. Not made of the number of the try: a job that is put back when a server
 * stops has the same one again. The token itself stays out of the log.
 */
const runOf = ({ id, token }: Pick<TakenJob, "id" | "token">): string =>
  createHash("sha256").update(`${id} ${token}`).digest("hex").slice(0, 32);

/** Runs a job in its line and with its own end, wherever it was taken. */
export function jobRunnerOf(
  app: PreparedApp,
  open: ServedDatabase,
  {
    notAwaited,
    traces,
    ...options
  }: Pick<JobOptions, "runner" | "services" | "links" | "notAwaited"> & { readonly traces?: AppTraces | undefined },
): WorkerOptions["run"] {
  const run = runJobWith(app, open, options);
  return async (job, signal, begins) => {
    const own = runOf(job);
    const traced = traces?.job(job, own);
    const running = {
      number: job.request,
      run: own,
      signal,
      onLeft: (listener: () => void) => signal.addEventListener("abort", listener, { once: true }),
    };
    const inItsLine = <T>(work: () => Promise<T>) => {
      const over = Promise.withResolvers<void>();
      running.onLeft(over.resolve); // The try is over, whatever its code still does.
      const inPlace = () =>
        withPlace(() => {
          standIn(job.workspaceId, { asJob: true });
          return work().finally(over.resolve);
        }, over.promise);
      return inRequest(running, notAwaited, () => (traced === undefined ? inPlace() : traced.inside(inPlace)));
    };
    // One that is given up in the middle ends its trace as well.
    running.onLeft(() => traced?.end({ error: signal.reason }));
    const save = await inItsLine(() => run(job, signal, begins)).catch((error: unknown) => {
      traced?.end({ error });
      throw error;
    });
    if (save === undefined) {
      traced?.end();
    }
    // What it started is saved after its code, by whoever ends the job, and perhaps several times.
    return (
      save &&
      (() =>
        inItsLine(() => {
          nameRequest({ job: job.name });
          return save();
        }).then(
          (isOurs) => {
            traced?.end();
            return isOurs;
          },
          (error: unknown) => {
            traced?.end({ error });
            throw error;
          },
        ))
    );
  };
}

export function workerOf(
  app: PreparedApp,
  open: ServedDatabase,
  run: WorkerOptions["run"],
  { reporter, show, numbers }: Pick<JobOptions, "reporter" | "show"> & { readonly numbers?: AppNumbers | undefined },
): Worker {
  return new Worker({
    store: jobStoreOf(open.database),
    places: app.app.core.get<number>("jobPlaces"),
    jobs: app.jobs,
    ...(open.ownPlan && { schedules: scheduleWork(app, { database: open.database, ...open.ownPlan }) }),
    run,
    onFailedTry: ({ error, ...failed }) =>
      reporter.failedTry({
        ...failed,
        ...(error !== undefined && { error: show(error) }),
        ...(error instanceof GivenUp && error.given !== undefined && { given: error.given }),
      }),
    onEndedTry({ id, token, ...ended }) {
      numbers?.job(ended);
      reporter.endedTry({ ...ended, run: runOf({ id, token }) });
    },
    onUnknown: (name) => reporter.unknownJob(name),
    onBrokenOff: (name, count) => reporter.jobsBrokenOff(name, count),
    onTrouble: (error) => reporter.jobsNotTaken(show(error)),
  });
}

function runJobWith(
  app: PreparedApp,
  open: ServedDatabase,
  { runner, services, links }: Pick<JobOptions, "runner" | "services" | "links">,
) {
  const records = recordsOn(app, open);
  const checkInput = jobInputChecker(app.jobs);
  /** The input of work at fixed times is only for which times it stands. A job from before can have its name, and another input. */
  const readInput = ({ name, schedule }: AppJob, input: Json) => {
    const due = schedule && dueIn(input);
    const saved = schedule === undefined ? input : {};
    const checked = checkInput(name, saved);
    if (!checked.ok || (schedule !== undefined && due === undefined)) {
      throw new JobEnded("input.invalid", "The job was saved with another input than this release has for it.");
    }
    return { saved, values: checked.values, due };
  };
  const runReading = readingJobs(app, services);
  const giveUpOf = giveUpIn(app);
  return async (taken: TakenJob, signal: AbortSignal, begins: () => void): Promise<SaveEnd | undefined> => {
    const { name, workspaceId, id } = taken;
    const known = app.jobs.get(name);
    if (known === undefined) {
      throw new TypeError("The worker takes only jobs that this app has.");
    }
    nameRequest({ job: name });
    const role = roleOf(known);
    const own = records();
    const asker = role === undefined ? personIn(taken) : undefined;
    nameCaller(workspaceId, asker === undefined ? "system" : loggedCaller(asker));
    const bearers = asker === undefined ? ofRole(role) : ofAsker(own.bearersOf, asker, taken.secret);
    // Before any code of the job runs. Without a connection, this is no try yet.
    await own.database.read(workspaceId, bearers);
    const { saved, values, due } = readInput(known, taken.input);
    const linkTo = await linksOf(open, links, workspaceId);
    await open.clock.ready();
    const job = Object.freeze({ id, try: taken.try, signal, giveUp: giveUpOf(known.owner) });
    signal.throwIfAborted(); // The try is over already, so none of its code runs.
    const by = asker === undefined ? ofSystem(role) : withSecret(asker, taken.secret);
    const running = runningOf(taken, known);
    // Last of all: from now on its code has begun, so what comes due is left out.
    const givenWith = await givenTo(open, taken, due);
    const about = { workspace: workspaceId, linkTo, job };
    if (known.writes === undefined) {
      const now = open.clock.now().toISOString();
      const code = runReading(known, { workspaceId, bearers, asker }, own);
      const starts = runner.startsOf({ ...running, workspaceId, name, owner: known.owner, asker: asker ?? by });
      begins();
      return withStarts(starts, () => code({ ...about, ...givenWith(values), now, later: starts.later }, signal));
    }
    const before = own.beforehand(own.store, { workspaceId, asker: by });
    await triedAgainIfHidden(
      runChangeOfJob(
        runner,
        { taken: { ...taken, input: saved }, running, asker: by, before, begins },
        (ctx, input) => {
          const { data, can, use, log, measure, run, emit, later, newId, settings, now, round, divide } = ctx;
          const own = { data, can, use, log, measure, run, emit, later, newId, settings, now, round, divide };
          return known.run(Object.freeze({ ...about, ...givenWith(input), ...own }) as never);
        },
      ),
    );
    return undefined; // Its end was part of the change.
  };
}

/**
 * The input of a job, or for which times a run of work at fixed times stands. The row of the schedule says that, or the row of
 * the job, if it is not the last run any more.
 */
async function givenTo({ database }: ServedDatabase, { workspaceId, name, id }: TakenJob, own: Due | undefined) {
  if (own === undefined) {
    return (input: unknown) => ({ input });
  }
  const due = (await scheduleStoreOf(database).begin({ workspaceId, name, id })) ?? own;
  return () => ({ due: Object.freeze(due) });
}

/** Gives what it has started, once its code is done. After that, and after an error, it can start nothing more. */
async function withStarts(starts: JobStarts, code: () => unknown): Promise<SaveEnd | undefined> {
  try {
    await code();
    return savingWith(starts.end());
  } catch (error) {
    // What `later` has refused counts first, whatever the code made of it. A circle ends with it, so it is not tried again.
    const refused = refusalIn(starts) ?? error;
    throw endedForGood(refused);
  } finally {
    starts.close();
  }
}

function refusalIn(starts: JobStarts): unknown {
  try {
    starts.end();
    return undefined;
  } catch (error) {
    return error;
  }
}

/** What the jobs that it starts get from it. The row decides, also if a new release has changed the definition. */
function runningOf({ id, token, request, chain, asker, secret, upTo }: TakenJob, known: AppJob) {
  const most = upTo ?? known.upTo;
  const startedBy = { asker: asker as unknown as Asker, ...(secret !== undefined && { secret }) };
  return { id, token, request, chain, startedBy, ...(most !== undefined && { upTo: most }) };
}

/** A record that is hidden now can be there for the next try. */
const savingWith = (end: SaveEnd | undefined): SaveEnd | undefined =>
  end &&
  (() =>
    triedAgainIfHidden(end()).catch((error: unknown) => {
      throw endedForGood(error);
    }));

function endedForGood(error: unknown): unknown {
  const isTooMany = error instanceof DataError && error.code === "job.too_many";
  return isTooMany || error instanceof JobForNobody ? new JobEnded(error.code, error.message, { cause: error }) : error;
}

const triedAgainIfHidden = <T>(ended: Promise<T>): Promise<T> =>
  ended.catch((error: unknown) => {
    throw error instanceof HiddenFromJob
      ? new NotYetPossible("data.not_found", error.message, { cause: error })
      : error;
  });

/** For the jobs without `writes`. They read as a route without `writes` does, outside of any transaction of their own. */
function readingJobs(app: PreparedApp, services: AppServices) {
  const collections = [...app.model.collections, ...app.model.core].map(({ name }) => name);
  const contextOf = contextsOf(app.app);
  return ({ name, owner, rounds, run }: AppJob, reader: Parameters<typeof readingAs>[0], records: RequestRecords) =>
    (given: object, signal: AbortSignal): unknown => {
      const life = {
        get isOver() {
          return signal.aborted;
        },
        isAnswered: false,
        askedLate() {},
        heldForGood() {},
      };
      // Nobody waits for an answer here, so the code and the row get the code of the database.
      const reading = readingAs(reader, records, (work) => work);
      const own = owner === "app" ? services : services.of(owner);
      const hasRight = rightsOfBearers(app, () => records.database.read(reader.workspaceId, reader.bearers));
      const { ofCode, data, can, use, log, measure } = readingWith(reading, {
        ...{ collections, life, hasRight, services: own },
      });
      const all = {
        data: namingWrites(name, data),
        can,
        use,
        log,
        measure,
        ...roundingBy(name, rounds as Rounds),
        settings: contextOf(owner).settings,
        ...given,
      };
      return untilCanEnds(ofCode, () => run(Object.freeze(all) as never));
    };
}

/**
 * For whom a job without a role of its own runs. Its row can name a role, that of a route in which nobody was signed in, if the
 * job had one of its own when it was enqueued. That one was never meant for it.
 */
function personIn({ asker }: TakenJob): Asker {
  const from = asker as unknown as Asker;
  if (from.kind === "system") {
    throw new JobEnded(
      "job.needs_role",
      "Nobody caused this job for whom it could run, and it has no role of its own.",
    );
  }
  return from;
}

const roleOf = (job: AppJob): string | undefined =>
  jobHasRole(job) ? (job.runsAs ?? `${job.owner}.system`) : undefined;
const ofSystem = (role = ""): Asker => ({ kind: "system", role });
const withSecret = (asker: Asker, secret: string | undefined): Asker =>
  asker.kind === "token" && secret !== undefined ? { ...asker, secret } : asker;

const ofRole =
  (role = ""): BearersIn =>
  async () => [{ kind: "system", roles: [role] }];

/**
 * In each transaction anew: whoever was suspended meanwhile reads nothing more, and neither does a job whose token was
 * stopped or has ended, or whose secret has. The other secret of the token did not begin it, so it does not help.
 */
function ofAsker(bearersOf: (asker: Asker) => BearersIn, asker: Asker, secret: string | undefined): BearersIn {
  const person = bearersOf(asker.kind === "token" ? { kind: "member", member: asker.member } : asker);
  return async (session) => {
    const found = await person(session);
    if (found.length === 0) {
      throw new JobEnded("auth.principal_inactive", "Whoever caused this job is not active any more.");
    }
    const counts =
      asker.kind !== "token" || (secret !== undefined && (await secretCounts(session, asker.token, secret)));
    if (!counts) {
      throw new JobEnded("auth.token_ended", "The token that caused this job was stopped, or it has ended.");
    }
    return found;
  };
}

/**
 * No request came by an address, so each link has the common one, with the name of the company. If nobody can say the name now,
 * only a job that makes a link fails, and it is tried again.
 */
async function linksOf({ workspaces, find }: ServedDatabase, settings: LinkSettings, id: string) {
  const links = linksFor({}, settings);
  if (workspaces === "one") {
    return linkToWith(links);
  }
  const found = await find({ id }).then(
    (company) => ({ company }),
    (error: unknown) => ({ error }),
  );
  return linkToWith({
    before: links.before,
    linkTo(path) {
      if ("error" in found) {
        throw found.error;
      }
      return links.linkTo(path, found.company?.name);
    },
  });
}
