// Compares the jobs with what they were to do: a letter for each payment, and a draft for each bill.
import type { ServerEntry, StoredState, TrialLists } from "../support/lists.ts";
import { type Kill, killsIn, type TrialRequest } from "./requests.ts";

/** After that, another server has begun the job of a killed one, if one is free. */
const longestPause = 120_000;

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
  /** From the kill between two runs to the second one. Undefined: no kill explains it. */
  readonly pause: number | undefined;
}

export function repeatedJobs({ letters, servers }: TrialLists): readonly RepeatedJob[] {
  const kills = killsIn(servers);
  const started = servers.filter((entry): entry is StartedJob => entry.event === "job started");
  return [...repeatedIn("letter", letters, kills), ...repeatedIn("bill", started, kills)];
}
type StartedJob = Extract<ServerEntry, { event: "job started" }>;
/** Whoever takes a letter does not know which server has sent it. */
interface JobRun {
  readonly job: string;
  readonly at: number;
  readonly server?: string;
}

function repeatedIn(kind: RepeatedJob["kind"], runs: readonly JobRun[], kills: readonly Kill[]): RepeatedJob[] {
  return [...Map.groupBy(runs, ({ job }) => job)].flatMap(([job, all]) =>
    all.slice(1).map((run, index) => {
      const before = all[index];
      const kill = kills.findLast(
        ({ at, server }) =>
          before !== undefined && before.at < at && at < run.at && (before.server ?? server) === server,
      );
      return { job, kind, pause: kill && run.at - kill.at };
    }),
  );
}

export const lateJobs = (repeated: readonly RepeatedJob[]) =>
  repeated
    .filter(({ pause }) => pause === undefined || pause > longestPause)
    .map(({ job, kind, pause }) =>
      pause === undefined
        ? `the ${kind} of the job ${job} was begun twice, and no server was killed in between`
        : `the ${kind} of the job ${job} was begun again only ${pause} ms after the kill`,
    );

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

export const errorsInLogs = (servers: readonly ServerEntry[]) =>
  servers.flatMap((entry) => (entry.event === "error" ? [`server ${entry.server} at ${entry.at}: ${entry.code}`] : []));
