// Counts the lists of a trial of any length, and says whether something was lost, was done twice or was shown to somebody else. It
// reads them once from front to back, so a whole day fits into little memory.
import {
  type EndedEntry,
  type FaultEntry,
  type HistoryEntry,
  type LetterEntry,
  requestKinds,
  type SentEntry,
  type ServerEntry,
  type StoredState,
} from "../support/lists.ts";
import { faultsFrom } from "./faults.ts";
import { type JobHits, Jobs } from "./jobs.ts";
import type { AnswerHits } from "./lost-answers.ts";
import { type AppCounts, KnownRecords, type StoredEntry } from "./records.ts";
import { type Explained, type RequestHits, Requests } from "./requests.ts";
import { type CountedRow, Rows } from "./rows.ts";
import { compareServers } from "./servers.ts";

export interface DayLists {
  readonly requests: Iterable<SentEntry | EndedEntry>;
  readonly letters: Iterable<LetterEntry>;
  readonly servers: Iterable<ServerEntry>;
  readonly faults: Iterable<FaultEntry>;
  readonly records: Iterable<StoredEntry>;
  /** By the record and then by the version. */
  readonly history: Iterable<HistoryEntry>;
  readonly jobs: StoredState["jobs"];
  readonly countedByApp: AppCounts;
}
export interface Hits extends AnswerHits, RequestHits, JobHits {
  /** All answers that were lost after the change was saved. */
  readonly answerLost: number;
  /** Of each kind, how many faults began while a change was on its way to a server that they hit. */
  readonly faults: Readonly<Record<string, number>>;
}
export interface DayCount {
  readonly result: "passed" | "failed" | "not shown";
  readonly rows: readonly CountedRow[];
  readonly hits: Hits;
  /** By the kind of the fault. */
  readonly explained: Readonly<Record<string, Explained>>;
}
export type Lowest = Partial<Omit<Hits, "faults">> & { readonly faults?: Hits["faults"] };

/** `lowest` has to be reached for "passed". Below it, or if a row had nothing to look at, the trial has shown nothing. */
export function countDay(lists: DayLists, lowest: Lowest): DayCount {
  const rows = new Rows();
  const servers = [...lists.servers];
  const faults = faultsFrom(servers, lists.faults);
  const records = new KnownRecords(rows);
  const jobs = new Jobs(rows, faults);
  const requests = new Requests(rows, faults, records, jobs);
  for (const entry of lists.requests) {
    requests.read(entry);
  }
  requests.end();
  const { endedAt } = requests;
  jobs.compare(lists.letters, servers, lists.jobs, endedAt);
  records.compare(lists.records, requests.lost.watching(lists.history), lists.countedByApp, endedAt);
  compareServers(rows, servers, faults);
  const met: Record<string, number> = {};
  for (const { kind } of requests.met) {
    met[kind] = (met[kind] ?? 0) + 1;
  }
  const { newLost, changeLost, paymentLost } = requests.lost.hits;
  const hits: Hits = {
    answerLost: newLost + changeLost + paymentLost,
    ...requests.lost.hits,
    ...requests.hits,
    ...jobs.hits,
    faults: met,
  };
  const all = rows.all();
  const isWhole = requestKinds.every((kind) => requests.confirmedKinds.has(kind)) && hasLooked(all, lowest);
  const isWrong = all.some(({ wrong }) => wrong > 0);
  return {
    result: isWrong ? "failed" : isWhole && isEnough(hits, lowest) ? "passed" : "not shown",
    rows: all,
    hits,
    explained: Object.fromEntries(requests.explained),
  };
}

function isEnough({ faults, ...hits }: Hits, { faults: fewest = {}, ...lowest }: Lowest): boolean {
  return (
    Object.entries(lowest).every(([kind, count]) => hits[kind as keyof typeof hits] >= count) &&
    Object.entries(fewest).every(([kind, count]) => (faults[kind] ?? 0) >= count)
  );
}

/** A trial with one company, or without two people at the same record, has nothing for these rows. */
function hasLooked(
  rows: readonly CountedRow[],
  { sameVersion = 0, companiesCompared = 0, faults = {} }: Lowest,
): boolean {
  const isAsked: Partial<Record<CountedRow["row"], boolean>> = {
    "nobody sees another company": companiesCompared > 0,
    "of several who change one version, one hears yes": sameVersion > 0,
    "nothing of a killed server is left": "killed" in faults,
  };
  return rows.every(({ row, checked }) => checked > 0 || isAsked[row] === false);
}
