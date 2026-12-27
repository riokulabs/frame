// Compares the lists of a trial in which servers were killed, and says whether something was lost, was done twice, or whether the
// trial hit too little to show it.
import { requestKinds, type StoredState, type TrialLists } from "../support/lists.ts";
import {
  billRequests,
  billsWithoutRun,
  errorsInLogs,
  firstRuns,
  jobsLeft,
  lateFirstRuns,
  leftByServers,
  type RepeatedJob,
  repeatedJobs,
  wrongBills,
  wrongLetters,
  wrongRepeats,
} from "./jobs.ts";
import {
  answersForOthers,
  type CustomerRead,
  confirmedChanges,
  customerReads,
  recordsOfRefused,
  repeatedRequests,
  wrongChanges,
  wrongCounts,
  wrongHistory,
  wrongNewRecords,
  wrongReads,
  wrongRepeatedAnswers,
} from "./records.ts";
import {
  brokenRequests,
  failuresOfLivingServers,
  killsIn,
  mistakesInLists,
  requestsIn,
  requestsWithoutEnd,
  serversThatStayedAway,
  type TrialRequest,
} from "./requests.ts";

export type RowName =
  | "the lists fit together"
  | "every request has an end"
  | "only the killed server fails"
  | "a repeated request gets the first answer"
  | "each answer is about the right record"
  | "each new record is there once"
  | "a refused request saves nothing"
  | "each confirmed change is there once"
  | "who saved something reads it everywhere"
  | "the history has each change once"
  | "a letter for each payment, and no other"
  | "each bill is written once"
  | "each job runs soon, also if its server was killed"
  | "a killed server comes back"
  | "no job is left"
  | "nothing of a killed server is left"
  | "no server has an error in its log"
  | "the app shows as many records as the database has";

export interface CountedRow {
  readonly row: RowName;
  /** How many requests, records or jobs it looked at. */
  readonly checked: number;
  readonly wrong: number;
  readonly examples: readonly string[];
}
/** What a kill has to meet, so that the trial shows something. */
export interface Hits {
  /** A request that broke off before its change was saved. */
  readonly notSaved: number;
  /** A change that was saved, and whoever asked for it heard nothing. */
  readonly answerLost: number;
  /** A letter that was sent, and the server died before its job had ended. */
  readonly letterRepeated: number;
  /** A job that writes, and that died with its server. */
  readonly jobRepeated: number;
  /** A read at another server than the one that has confirmed the last change. */
  readonly readElsewhere: number;
}
export interface TrialCount {
  readonly result: "passed" | "failed" | "not shown";
  readonly rows: readonly CountedRow[];
  readonly hits: Hits;
}

/** For 27 kills in one hour. If a trial does not reach one of them, kill more often, and do not lower the number. */
const lowestInAnHour: Hits = { notSaved: 20, answerLost: 5, letterRepeated: 10, jobRepeated: 5, readElsewhere: 100 };
const mostExamples = 10;

/** `lowest` has to be reached for "passed". Below it, or if a row had nothing to look at, the trial has shown nothing. */
export function countTrial(lists: TrialLists, lowest: Hits = lowestInAnHour): TrialCount {
  const requests = requestsIn(lists);
  const repeated = repeatedJobs(lists);
  const reads = customerReads(requests);
  const rows = rowsOf(lists, requests, repeated, reads);
  const hits = hitsIn(lists.stored, requests, repeated, reads);
  const isEnough = (Object.keys(lowest) as (keyof Hits)[]).every((kind) => hits[kind] >= lowest[kind]);
  const confirmed = new Set(requests.filter(({ outcome }) => outcome === "confirmed").map(({ kind }) => kind));
  const isWhole = rows.every(({ checked }) => checked > 0) && requestKinds.every((kind) => confirmed.has(kind));
  const isWrong = rows.some(({ wrong }) => wrong > 0);
  return { result: isWrong ? "failed" : isEnough && isWhole ? "passed" : "not shown", rows, hits };
}

function rowsOf(
  lists: TrialLists,
  requests: readonly TrialRequest[],
  repeated: readonly RepeatedJob[],
  reads: readonly CustomerRead[],
): readonly CountedRow[] {
  const { stored, servers, letters } = lists;
  const records = stored.customers.length + stored.projects.length + stored.invoices.length;
  const runs = firstRuns(requests, lists);
  const refused = requests.filter(({ outcome }) => outcome === "refused").length;
  const bills = billRequests(requests).length;
  const row = (name: RowName, checked: number, problems: readonly string[]): CountedRow => ({
    row: name,
    checked,
    wrong: problems.length,
    examples: problems.slice(0, mostExamples),
  });
  return [
    row("the lists fit together", lists.requests.length, mistakesInLists(lists, requests)),
    row("every request has an end", requests.length, requestsWithoutEnd(requests)),
    row("only the killed server fails", requests.length, failuresOfLivingServers(requests)),
    row("a repeated request gets the first answer", repeatedRequests(requests).length, wrongRepeatedAnswers(requests)),
    row("each answer is about the right record", requests.length, answersForOthers(requests, stored)),
    row("each new record is there once", records, wrongNewRecords(requests, stored)),
    row("a refused request saves nothing", refused, recordsOfRefused(requests, stored)),
    row("each confirmed change is there once", confirmedChanges(requests).length, wrongChanges(requests, stored)),
    row("who saved something reads it everywhere", reads.length, wrongReads(reads)),
    row("the history has each change once", stored.history.length, wrongHistory(stored)),
    row("a letter for each payment, and no other", letters.length, wrongLetters(lists)),
    row("each bill is written once", bills, wrongBills(requests, stored)),
    row("each job runs soon, also if its server was killed", runs.length + repeated.length, [
      ...lateFirstRuns(runs, servers),
      ...wrongRepeats(repeated),
      ...billsWithoutRun(requests, servers),
    ]),
    row("a killed server comes back", killsIn(servers).length, serversThatStayedAway(servers)),
    row("no job is left", letters.length + bills, jobsLeft(stored)),
    row("nothing of a killed server is left", killsIn(servers).length, leftByServers(servers)),
    row("no server has an error in its log", servers.length, errorsInLogs(servers)),
    row("the app shows as many records as the database has", records, wrongCounts(stored)),
  ];
}

function hitsIn(
  stored: StoredState,
  requests: readonly TrialRequest[],
  repeated: readonly RepeatedJob[],
  reads: readonly CustomerRead[],
): Hits {
  const broken = brokenRequests(stored, requests);
  // A job that ran twice without a kill is a fault, and no hit.
  const killed = repeated.filter(({ pause }) => pause !== undefined);
  return {
    notSaved: broken.filter(({ saved }) => saved === "a later one").length,
    answerLost: broken.filter(({ saved }) => saved === "the broken one").length,
    letterRepeated: killed.filter(({ kind }) => kind === "letter").length,
    jobRepeated: killed.filter(({ kind }) => kind === "bill").length,
    readElsewhere: reads.filter(({ isElsewhere }) => isElsewhere).length,
  };
}
