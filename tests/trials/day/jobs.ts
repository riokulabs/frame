// Compares the jobs with what they were to do: a letter for each payment, and one invoice for each bill.
import type { LetterEntry, ServerEntry, StoredState } from "../support/lists.ts";
import type { Fault } from "./faults.ts";
import type { StartedWork } from "./requests.ts";
import type { Rows } from "./rows.ts";

/** After that, another server has begun a job that waits, if one is free. */
const longestPause = 120_000;
/** A fault is written down before it begins, so a server still does something for a moment. */
const lastMoment = 1000;
/** A job of the trial takes about a second. A fault that begins later than this after its begin has not hit it. */
const longestRun = 10_000;
/** With the third server that goes down with it, a job has failed. */
const mostFaultsOfJob = 2;
/** The route starts the bill this long after the request. */
const billDelay = 5000;

const row = "each job runs soon, and again only after a fault";
type JobKind = "letter" | "bill";
interface Due {
  readonly request: string;
  readonly at: number;
  firstRun?: number;
}
interface Run {
  readonly job: string;
  readonly at: number;
  readonly server: string;
}
export interface JobHits {
  /** Begun again because of a fault. */
  letterRepeated: number;
  jobRepeated: number;
}

export class Jobs implements StartedWork {
  readonly hits: JobHits = { letterRepeated: 0, jobRepeated: 0 };
  readonly #rows: Rows;
  readonly #faults: readonly Fault[];
  readonly #due = { letter: new Map<string, Due>(), bill: new Map<string, Due>() };
  readonly #lastRun = new Map<string, Run>();

  constructor(rows: Rows, faults: readonly Fault[]) {
    this.#rows = rows;
    this.#faults = faults;
  }

  paid(invoice: string, request: string, at: number): void {
    this.#due.letter.set(invoice, { request, at });
  }

  billed(project: string, request: string, at: number): void {
    this.#due.bill.set(project, { request, at: at + billDelay });
  }

  compare(letters: Iterable<LetterEntry>, servers: readonly ServerEntry[], left: StoredState["jobs"], endedAt: number) {
    const jobOf = new Map<string, string>();
    for (const letter of letters) {
      this.#compareLetter(letter, jobOf);
      this.#ran("letter", letter, letter.invoice);
    }
    for (const entry of servers) {
      if (entry.event === "job started") {
        this.#ran("bill", entry, entry.project);
      }
    }
    for (const [invoice, { request, at }] of this.#due.letter) {
      if (!jobOf.has(invoice)) {
        const what = `${request}: the invoice ${invoice} is paid, and has no letter`;
        this.#rows.wrong("a letter for each payment, and no other", at, what);
      }
    }
    for (const kind of ["letter", "bill"] as const) {
      for (const due of this.#due[kind].values()) {
        this.#compareFirst(kind, due);
      }
    }
    this.#rows.checked("no job is left", this.#due.letter.size + this.#due.bill.size);
    for (const { id, name, state, code = "" } of left) {
      this.#rows.wrong("no job is left", endedAt, `${name} ${id} is ${state} ${code}`.trim());
    }
  }

  #compareLetter({ invoice, job, at }: LetterEntry, jobOf: Map<string, string>): void {
    const name = "a letter for each payment, and no other";
    this.#rows.checked(name);
    const before = jobOf.get(invoice);
    if (!this.#due.letter.has(invoice)) {
      this.#rows.wrong(name, at, `the invoice ${invoice} has a letter, and nobody has paid it`);
    } else if (before !== undefined && before !== job) {
      this.#rows.wrong(name, at, `the invoice ${invoice} has the jobs ${before} and ${job}`);
    }
    jobOf.set(invoice, job);
  }

  #ran(kind: JobKind, { job, at, server }: Run, about: string): void {
    const due = this.#due[kind].get(about);
    if (due !== undefined) {
      due.firstRun = Math.min(due.firstRun ?? at, at);
    }
    const before = this.#lastRun.get(job);
    this.#lastRun.set(job, { job, at, server });
    if (before === undefined) {
      return;
    }
    this.#rows.checked(row);
    if (this.#faults.some((fault) => mayRunAgain(fault, before, { job, at, server }))) {
      this.hits[kind === "letter" ? "letterRepeated" : "jobRepeated"] += 1;
    } else {
      const what = `the ${kind} of the job ${job} was begun at server ${before.server}, and ${at - before.at} ms later at ${server}`;
      this.#rows.wrong(row, at, what);
    }
  }

  /** A server can go down with a job before anybody outside hears of it. So each fault in that time gives it a new time to begin. */
  #compareFirst(kind: JobKind, { request, at, firstRun }: Due): void {
    this.#rows.checked(row);
    if (firstRun === undefined) {
      // A payment without a letter has a row of its own.
      if (kind === "bill") {
        this.#rows.wrong(row, at, `${request}: no server says that it has begun this bill`);
      }
      return;
    }
    let latest = at + longestPause;
    let count = 0;
    for (const fault of this.#faults) {
      const canDelay = fault.jobAgainMs !== undefined && fault.at <= latest && endOf(fault) >= at;
      // While nothing can be saved, no server has the job, so that takes none of its tries.
      if (canDelay && (fault.stopsAll || count < mostFaultsOfJob)) {
        latest = Math.max(latest, endOf(fault) + longestPause);
        count += fault.stopsAll ? 0 : 1;
      }
    }
    if (firstRun > latest) {
      this.#rows.wrong(row, at, `the first run for ${kind} ${request} came ${firstRun - at} ms after it was due`);
    }
  }
}

/** Another server can go on without a killed one at once, and without the database only when it is back. */
const endOf = ({ kind, at, until }: Fault): number => (kind === "killed" ? at : until);

/**
 * Either the server that had begun the job was hit while it ran. Or this one had stood still with the job, and goes on
 * where it was, although another one has done it meanwhile.
 */
function mayRunAgain(fault: Fault, before: Run, now: Run): boolean {
  const { at, until, tailMs, jobAgainMs, servers, savesLate } = fault;
  if (jobAgainMs === undefined || now.at > endOf(fault) + longestPause) {
    return false;
  }
  const wasRunning = at <= before.at + longestRun && before.at < endOf(fault) + lastMoment;
  const wasHit = servers.includes(before.server) && wasRunning && now.at >= at + jobAgainMs;
  const wokeUp = savesLate === true && servers.includes(now.server) && now.at >= until && now.at <= until + tailMs;
  return wasHit || wokeUp;
}
