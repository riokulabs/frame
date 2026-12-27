// Counts the lists of a trial of any length, and says whether something was lost, was done twice or was shown to somebody else. It
// reads them once from front to back, so a whole day fits into little memory.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { entriesOf } from "../support/list-file.ts";
import {
  type EndedEntry,
  type FaultEntry,
  type HistoryEntry,
  type LetterEntry,
  listFiles,
  requestKinds,
  type SentEntry,
  type ServerEntry,
  type StoredState,
  type TrialLists,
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
  /** Of each kind, how many faults began while a change was on its way to a server that they hit. */
  readonly faults: Readonly<Record<string, number>>;
}
export interface DayCount {
  readonly result: "passed" | "failed" | "not shown";
  readonly rows: readonly CountedRow[];
  readonly hits: Hits;
  /** By the kind of the fault. No row counts these, so look at them: people have waited for them all the same. */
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
  const hits: Hits = { ...requests.lost.hits, ...requests.hits, ...jobs.hits, faults: met };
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

/** Those of a day. What is stored stands there one record to a line, because all of it does not fit into one text. */
export const dayFiles = {
  ...listFiles,
  faults: "faults.jsonl",
  records: "records.jsonl",
  history: "history.jsonl",
  rest: "rest.json",
} as const;

export function readDay(folder: string): DayLists {
  const rest: Pick<DayLists, "jobs" | "countedByApp"> = JSON.parse(readFileSync(join(folder, dayFiles.rest), "utf8"));
  return {
    requests: entriesOf(folder, dayFiles.requests),
    letters: entriesOf(folder, dayFiles.letters),
    servers: entriesOf(folder, dayFiles.servers),
    faults: existsSync(join(folder, dayFiles.faults)) ? entriesOf(folder, dayFiles.faults) : [],
    records: entriesOf(folder, dayFiles.records),
    history: entriesOf(folder, dayFiles.history),
    jobs: rest.jobs,
    countedByApp: rest.countedByApp,
  };
}

/** The lists of a shorter trial, which fit into memory. */
export function dayFrom(
  { requests, letters, servers, stored }: TrialLists,
  faults: readonly FaultEntry[] = [],
): DayLists {
  const { customers, projects, invoices, history, jobs, countedByApp } = stored;
  return {
    requests,
    letters,
    servers,
    faults,
    jobs,
    countedByApp,
    records: [
      ...customers.map((one) => ({ type: "customer" as const, ...one })),
      ...projects.map((one) => ({ type: "project" as const, ...one })),
      ...invoices.map((one) => ({ type: "invoice" as const, ...one })),
    ],
    history: history.toSorted((a, b) => (a.record === b.record ? a.version - b.version : a.record < b.record ? -1 : 1)),
  };
}
