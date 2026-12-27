// Compares the jobs with what they were to do: a letter for each payment, and a draft for each bill.
import type { ServerEntry, StoredState, TrialLists } from "../support/lists.ts";
import { type Kill, killsIn, type TrialRequest } from "./requests.ts";

/** After that, another server has begun the job of a killed one, if one is free. */
const longestPause = 120_000;
/**
 * A server holds its jobs for 60 seconds and says so again every 15. So nobody else can take one of them sooner than 45 seconds after
 * the kill, less a little for a server that says so late.
 */
const shortestPause = 40_000;
/** A kill is written down before the signal goes out, so a server still does something for a moment. It is back only much later. */
const lastMoment = 1000;
/** The route starts the bill this long after the request. */
const billDelay = 5000;
const mostKillsOfJob = 2;

export function wrongLetters({ letters, stored }: TrialLists): string[] {
  const paid = new Set(stored.invoices.filter(({ status }) => status === "paid").map(({ id }) => id));
  const jobs = new Map([...Map.groupBy(letters, ({ invoice }) => invoice)].map(([id, all]) => [id, jobsOf(all)]));
  return [
    ...[...paid].filter((id) => !jobs.has(id)).map((id) => `the invoice ${id} is paid, and has no letter`),
    ...[...jobs.keys()].filter((id) => !paid.has(id)).map((id) => `the invoice ${id} has a letter, and is not paid`),
    ...[...jobs].filter(([, all]) => all.size > 1).map(([id, all]) => `the invoice ${id} has the jobs ${[...all]}`),
  ];
}
const jobsOf = (all: readonly { readonly job: string }[]) => new Set(all.map(({ job }) => job));

export const billRequests = (requests: readonly TrialRequest[]) =>
  requests.filter(({ kind, outcome }) => kind === "invoice.billLater" && outcome === "confirmed");

export function wrongBills(requests: readonly TrialRequest[], stored: StoredState): string[] {
  const drafts = Map.groupBy(stored.invoices, ({ project }) => project);
  return billRequests(requests)
    .map(({ id, about = "" }) => ({ id, about, count: drafts.get(about)?.length ?? 0 }))
    .filter(({ count }) => count !== 1)
    .map(({ id, about, count }) => `${id}: ${count} invoices for the project ${about}`);
}

export interface RepeatedJob {
  readonly job: string;
  readonly kind: "letter" | "bill";
  /** From the kill of the server that had begun it to the next run. Undefined: that server was not killed in between. */
  readonly pause: number | undefined;
}
type StartedJob = Extract<ServerEntry, { event: "job started" }>;
const startedJobs = (servers: readonly ServerEntry[]) =>
  servers.filter((entry): entry is StartedJob => entry.event === "job started");

export function repeatedJobs({ letters, servers }: TrialLists): readonly RepeatedJob[] {
  const kills = killsIn(servers);
  return [...repeatedIn("letter", letters, kills), ...repeatedIn("bill", startedJobs(servers), kills)];
}

function repeatedIn(
  kind: RepeatedJob["kind"],
  runs: readonly Pick<StartedJob, "job" | "at" | "server">[],
  kills: readonly Kill[],
): RepeatedJob[] {
  return [...Map.groupBy(runs, ({ job }) => job)].flatMap(([job, all]) =>
    all.slice(1).map((run, index) => {
      const before = all[index];
      // The first one: with a later kill, a job that waited for hours would seem to be on time.
      const kill = kills.find(
        ({ at, server }) =>
          before !== undefined && server === before.server && before.at < at + lastMoment && at < run.at,
      );
      return { job, kind, pause: kill && run.at - kill.at };
    }),
  );
}

export const wrongRepeats = (repeated: readonly RepeatedJob[]) =>
  repeated
    .filter(({ pause }) => pause === undefined || pause < shortestPause || pause > longestPause)
    .map(({ job, kind, pause }) =>
      pause === undefined
        ? `the ${kind} of the job ${job} was begun twice, and its server was not killed in between`
        : `the ${kind} of the job ${job} was begun again ${pause} ms after the kill`,
    );

export interface FirstRun {
  readonly what: string;
  readonly dueAt: number;
  readonly at: number;
}

/** The first letter for each payment, and the first run for each bill. A payment without a letter is found elsewhere. */
export function firstRuns(requests: readonly TrialRequest[], { letters, servers }: TrialLists): readonly FirstRun[] {
  const firstOf = <Run extends { readonly at: number }>(runs: readonly Run[], about: (run: Run) => string) =>
    new Map(
      [...Map.groupBy(runs, about)].map(([key, all]) => [
        key,
        all.reduce((first, { at }) => Math.min(first, at), all[0]?.at ?? 0),
      ]),
    );
  const sent = firstOf(letters, ({ invoice }) => invoice);
  const begun = firstOf(startedJobs(servers), ({ project }) => project);
  return requests.flatMap(({ id, kind, about = "", outcome, last }) => {
    const at = kind === "invoice.pay" ? sent.get(about) : kind === "invoice.billLater" ? begun.get(about) : undefined;
    const dueAt = (last?.at ?? 0) + (kind === "invoice.billLater" ? billDelay : 0);
    return outcome !== "confirmed" || at === undefined ? [] : [{ what: `the first run for ${kind} ${id}`, dueAt, at }];
  });
}

/**
 * A server can die with a job that it has taken, before anybody outside hears of it. So each kill in that time gives the job a new
 * time to begin, but for two kills at most: with the third one, a job has failed.
 */
export function lateFirstRuns(runs: readonly FirstRun[], servers: readonly ServerEntry[]): string[] {
  const kills = killsIn(servers);
  return runs.flatMap(({ what, dueAt, at }) => {
    let latest = dueAt + longestPause;
    for (const kill of kills.filter((one) => one.at >= dueAt).slice(0, mostKillsOfJob)) {
      latest = kill.at <= latest ? kill.at + longestPause : latest;
    }
    return at <= latest ? [] : [`${what} came ${at - dueAt} ms after it was due`];
  });
}

/** The draft can be there all the same. Then nobody knows how late its job came. */
export function billsWithoutRun(requests: readonly TrialRequest[], servers: readonly ServerEntry[]): string[] {
  const begun = new Set(startedJobs(servers).map(({ project }) => project));
  return billRequests(requests)
    .filter(({ about = "" }) => !begun.has(about))
    .map(({ id, about }) => `${id}: no server says that it has begun the bill for the project ${about}`);
}

export const jobsLeft = ({ jobs }: StoredState) =>
  jobs.map(({ id, name, state, code }) => `${name} ${id} is ${state}${code === undefined ? "" : ` with ${code}`}`);

/** A killed server has to be gone from the database too. One that nobody has inspected counts as wrong. */
export function leftByServers(servers: readonly ServerEntry[]): string[] {
  return killsIn(servers).flatMap(({ server, at }, index, kills) => {
    const next = kills.slice(index + 1).find((one) => one.server === server)?.at ?? Number.POSITIVE_INFINITY;
    const found = servers.find(
      (one) => one.event === "inspected" && one.server === server && one.at > at && one.at < next,
    );
    if (found?.event !== "inspected") {
      return [`server ${server}, killed at ${at}: nobody has inspected what is left`];
    }
    const { connections, transactions, locks } = found;
    return connections + transactions + locks === 0
      ? []
      : [`server ${server}, killed at ${at}: ${connections} connections, ${transactions} transactions, ${locks} locks`];
  });
}

/** A server that takes back the job of a killed one says so in its log. Nothing else may go wrong. */
export function errorsInLogs(servers: readonly ServerEntry[]): string[] {
  const kills = killsIn(servers);
  return servers.flatMap((entry) => {
    if (entry.event !== "error") {
      return [];
    }
    const isExplained =
      entry.code === "job.worker_lost" &&
      kills.some(({ at }) => entry.at - at >= shortestPause && entry.at - at <= longestPause);
    return isExplained ? [] : [`server ${entry.server} at ${entry.at}: ${entry.code}`];
  });
}
