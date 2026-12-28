// Follows the list of the sender from front to back. Only requests that have no end yet stay in memory, however long the trial was.
import type { EndedEntry, RequestKind, SentEntry } from "../support/lists.ts";
import { type Fault, FaultsNearby, isAllowed } from "./faults.ts";
import { type LostAnswer, LostAnswers } from "./lost-answers.ts";
import { type KnownRecords, versionOfStep } from "./records.ts";
import type { Rows } from "./rows.ts";

/** Whoever sent a request may repeat it for this long, and as long again after a fault in which nothing could be saved. */
const longestRequest = 60_000;
const slowestAttempt = 5000;
const shortestPause = 1000;
/** A list that has an entry twice has it soon after the first one. */
const longestMemory = 600_000;

/** The first request is still running, or the app cannot tell: whoever asked has to ask again. */
const inProgress = "request.in_progress";
const noOutcome = new Set([inProgress, "system.outcome_unknown"]);
const busy = "system.busy";
/** Nothing was saved, and the same request can work later. */
const canWorkLater = new Set([busy, "workspace.unavailable"]);
const changed = "data.version_conflict";
const allowed = "only what a fault allows goes wrong";

const isChange = ({ kind }: SentEntry) => kind !== "customer.read" && kind !== "customer.search";
/** Whoever sent it wanted a refusal, or was the later one of two who changed the same version. */
const isExpected = ({ expectsRefusal, from }: SentEntry, { status = 500, code = "" }: EndedEntry): boolean =>
  status < 500 &&
  !noOutcome.has(code) &&
  !canWorkLater.has(code) &&
  (expectsRefusal === true || (from !== undefined && code === changed));

interface Attempt {
  readonly sentAt: number;
  ended?: EndedEntry;
  /** The fault that explains why it failed. */
  fault?: Fault | undefined;
}
interface OpenRequest {
  readonly sent: SentEntry;
  readonly attempts: Attempt[];
  /** For a read, by what was confirmed when it was sent. */
  seen?: { readonly atLeast: number; readonly server: string };
}
/** A server that lives says that it is busy, perhaps because one that a fault hits holds this record. */
interface DoubtfulBusy {
  readonly record: string;
  readonly at: number;
  readonly what: string;
}
/** What the jobs begin with. */
export interface StartedWork {
  paid(invoice: string, request: string, at: number): void;
  billed(project: string, request: string, at: number): void;
}
export interface RequestHits {
  readElsewhere: number;
  /** Somebody heard that another one had changed the same version first. */
  sameVersion: number;
  /** Answers that were searched for the name of another company. */
  companiesCompared: number;
}

/** What one kind of fault did to those who asked a server that it hit. */
export interface Explained {
  /** Answers that would be mistakes without it. */
  answers: number;
  /** So many of them came when it was over already. */
  afterwards: number;
  /** So long somebody waited, in milliseconds, also for a good answer. */
  longestMs: number;
  /** How often a server that it did not hit said that the first attempt still runs, and for how long after that one was over. */
  stillRuns: number;
  longestStillRunsMs: number;
}

const nothing: Explained = { answers: 0, afterwards: 0, longestMs: 0, stillRuns: 0, longestStillRunsMs: 0 };

export class Requests {
  readonly lost: LostAnswers;
  readonly hits: RequestHits = { readElsewhere: 0, sameVersion: 0, companiesCompared: 0 };
  readonly explained = new Map<string, Explained>();
  /** The faults that began while a change was on its way to a server that they hit. */
  readonly met = new Set<Fault>();
  readonly confirmedKinds = new Set<RequestKind>();
  endedAt = 0;
  readonly #rows: Rows;
  readonly #faults: FaultsNearby;
  readonly #records: KnownRecords;
  readonly #work: StartedWork;
  readonly #open = new Map<string, OpenRequest>();
  /** Those that have an end, for a while. */
  readonly #closed = new Map<string, number>();
  readonly #doubtful: DoubtfulBusy[] = [];
  /** From when to when a server that a fault hit had a change of this record open. */
  readonly #held = new Map<string, { readonly from: number; readonly to: number }[]>();
  /** The statuses that others heard who had to ask once, by the kind, and those of whoever asked again. */
  readonly #usual = new Map<RequestKind, Set<number | undefined>>();
  readonly #repeated: { readonly kind: RequestKind; readonly id: string; readonly status: number; at: number }[] = [];

  constructor(rows: Rows, faults: readonly Fault[], records: KnownRecords, work: StartedWork) {
    this.#rows = rows;
    this.#faults = new FaultsNearby(faults);
    this.#records = records;
    this.#work = work;
    this.lost = new LostAnswers(rows);
  }

  read(entry: SentEntry | EndedEntry): void {
    this.#rows.begin(entry.at);
    this.#rows.checked("the lists fit together");
    this.endedAt = Math.max(this.endedAt, entry.at);
    if (entry.event === "sent") {
      this.#sent(entry);
    } else {
      this.#ended(entry);
    }
  }

  /** What only the end of the list can tell. */
  end(): void {
    for (const { sent, attempts } of this.#open.values()) {
      const what = `${sent.kind} ${sent.request} has no answer that says what became of it`;
      this.#rows.checked("every request has an end");
      this.#rows.wrong("every request has an end", attempts[0]?.sentAt ?? 0, what);
    }
    for (const { record, at, what } of this.#doubtful) {
      if (!this.#held.get(record)?.some(({ from, to }) => from <= at && to >= at)) {
        this.#rows.wrong(allowed, at, what);
      }
    }
    for (const { kind, id, status, at } of this.#repeated) {
      const usual = this.#usual.get(kind);
      this.#rows.checked("a repeated request gets the usual answer");
      if (usual !== undefined && !usual.has(status)) {
        const what = `${kind} ${id}: ${status}, and others hear ${[...usual].join(", ")}`;
        this.#rows.wrong("a repeated request gets the usual answer", at, what);
      }
    }
  }

  #sent(sent: SentEntry): void {
    const { request, attempt, at, kind, about = "" } = sent;
    const known = this.#open.get(request);
    const before = known?.attempts.at(-1);
    const pause = before?.ended?.status === undefined ? shortestPause : 0;
    const isInOrder =
      attempt === 1
        ? known === undefined && !this.#closed.has(request)
        : known?.attempts.length === attempt - 1 && before?.ended !== undefined && before.ended.at + pause <= at;
    if (!isInOrder) {
      this.#rows.wrong("the lists fit together", at, `${request}, attempt ${attempt}: sent twice, or too soon`);
      return;
    }
    const one: OpenRequest = known ?? { sent, attempts: [] };
    one.attempts.push({ sentAt: at });
    if (known === undefined) {
      this.#open.set(request, one);
      if (kind === "customer.change") {
        this.#records.sentChange(about);
      }
    }
    if (kind === "customer.read") {
      one.seen = this.#records.seenNow(about);
    }
  }

  #ended(ended: EndedEntry): void {
    const { request, attempt, at, status, code = "" } = ended;
    const one = this.#open.get(request);
    const last = one?.attempts.at(-1);
    if (one === undefined || last === undefined || one.attempts.length !== attempt || last.ended !== undefined) {
      const what = `${request}, attempt ${attempt}: ended twice, or before it was sent`;
      this.#rows.wrong("the lists fit together", at, what);
      return;
    }
    last.ended = ended;
    this.#judge(one, last, ended);
    this.#look(one, ended);
    // Whoever hears one of these asks again.
    const isOver = status !== undefined && !(status >= 400 && (noOutcome.has(code) || canWorkLater.has(code)));
    if (isOver) {
      this.#open.delete(request);
      this.#remember(request, at);
      this.#over(one, ended, status);
    }
  }

  /** Whether this attempt may have ended like this. */
  #judge({ sent, attempts }: OpenRequest, last: Attempt, ended: EndedEntry): void {
    const { at, server, status } = ended;
    const hitting = this.#faults.hitting(server, last.sentAt, at);
    const what = `${sent.kind} ${sent.request}, attempt ${attempts.length} at server ${server}`;
    this.#rows.checked(allowed);
    this.#meet(isChange(sent) ? hitting : [], last.sentAt);
    if ((status === undefined || status >= 400) && !isExpected(sent, ended)) {
      last.fault = hitting.find((fault) => isAllowed(fault, ended));
      if (last.fault === undefined) {
        this.#failed(sent, attempts, ended, what);
      } else {
        this.#explain(last.fault, at);
        this.#hold(last.fault, isChange(sent) ? sent.about : undefined);
      }
    }
    this.#compareWait(hitting, at, at - last.sentAt, what);
  }

  /** A change was on its way when these began. */
  #meet(faults: readonly Fault[], sentAt: number): void {
    for (const fault of faults) {
      if (sentAt <= fault.at) {
        this.met.add(fault);
      }
    }
  }

  /** No fault at this server explains it. */
  #failed({ about }: SentEntry, attempts: readonly Attempt[], { at, status, code = "" }: EndedEntry, what: string) {
    // The database may hold the change of a server that a fault hit for a while. Its outcome is known as soon as that is over.
    const broken = code === inProgress ? attempts.find(({ fault }) => fault !== undefined) : undefined;
    const how = status === undefined ? "no answer" : `${status} ${code}`.trim();
    if (code === busy && about !== undefined) {
      this.#doubtful.push({ record: about, at, what: `${what}: ${how}` });
    } else if (broken?.fault !== undefined) {
      const one = this.#explainedBy(broken.fault.kind);
      one.stillRuns += 1;
      one.longestStillRunsMs = Math.max(one.longestStillRunsMs, at - (broken.ended?.at ?? at));
    } else {
      this.#rows.wrong(allowed, at, `${what}: ${how}`);
    }
  }

  /** A change that got stuck holds its record until the server goes on. */
  #hold({ holdsRecords, at, until, tailMs }: Fault, record: string | undefined): void {
    if (holdsRecords && record !== undefined) {
      const held = { from: at, to: until + tailMs };
      const all = this.#held.get(record);
      all ? all.push(held) : this.#held.set(record, [held]);
    }
  }

  #explain({ kind, until }: Fault, at: number): void {
    const one = this.#explainedBy(kind);
    one.answers += 1;
    one.afterwards += at > until ? 1 : 0;
  }

  /** That a server was killed is no reason to wait for it. So this counts also for an attempt that a fault explains. */
  #compareWait(hitting: readonly Fault[], at: number, tookMs: number, what: string): void {
    const row = "nobody waits too long, also in a fault";
    this.#rows.checked(row);
    for (const { kind } of hitting) {
      const one = this.#explainedBy(kind);
      one.longestMs = Math.max(one.longestMs, tookMs);
    }
    // One that began later is not the reason why nobody had answered by then.
    const reasons = hitting.filter((fault) => fault.at <= at - tookMs + slowestAttempt);
    if (tookMs > Math.max(slowestAttempt, ...reasons.map(({ longestWaitMs = 0 }) => longestWaitMs))) {
      const during =
        hitting.length === 0 ? "" : `, while a fault hit it: ${hitting.map(({ kind }) => kind).join(", ")}`;
      this.#rows.wrong(row, at, `${what}: ${tookMs} ms${during}`);
    }
  }

  #explainedBy(kind: string): Explained {
    const one = this.explained.get(kind) ?? { ...nothing };
    this.explained.set(kind, one);
    return one;
  }

  /** What stands in an answer, also in one that refuses. */
  #look({ sent }: OpenRequest, { companies, at }: EndedEntry): void {
    if (companies === undefined) {
      return;
    }
    this.#rows.checked("nobody sees another company");
    this.hits.companiesCompared += 1;
    const others = companies.filter((company) => company !== sent.company);
    if (others.length > 0) {
      const what = `${sent.kind} ${sent.request} of ${sent.member} in ${sent.company} was shown ${others.join(", ")}`;
      this.#rows.wrong("nobody sees another company", at, what);
    }
  }

  #over(one: OpenRequest, ended: EndedEntry, status: number): void {
    const { kind, request, about = "", expectsRefusal, from } = one.sent;
    const { at, code = "" } = ended;
    const row = "every request has an end";
    this.#rows.checked(row);
    const isTooLate = from !== undefined && code === changed;
    const isRefusal = status >= 400 && status < 500;
    if (isTooLate) {
      this.hits.sameVersion += 1;
      this.#records.tooLate(request, about, from + 1, at);
    } else if (expectsRefusal ? !isRefusal : status >= 400) {
      this.#rows.wrong(row, at, `${kind} ${request} was answered with ${status} ${code}`.trim());
    }
    if (status >= 400) {
      this.#rows.checked("a refused request saves nothing");
      this.#records.refused(request, at);
      return;
    }
    const begun = Math.max(
      one.attempts[0]?.sentAt ?? at,
      // Its change was stuck there, or nothing could be saved anywhere.
      ...one.attempts.map(({ fault }) => (fault?.stopsAll || fault?.holdsRecords ? fault.until + fault.tailMs : 0)),
    );
    if (at - begun > longestRequest) {
      this.#rows.wrong(row, at, `${kind} ${request} was answered only after ${at - begun} ms`);
    }
    this.confirmedKinds.add(kind);
    this.#compareStatus(one, status, at);
    this.#confirmed(one, ended);
  }

  #compareStatus({ sent: { kind, request }, attempts }: OpenRequest, status: number, at: number): void {
    if (attempts.length > 1) {
      this.#repeated.push({ kind, id: request, status, at });
      return;
    }
    const usual = this.#usual.get(kind);
    usual ? usual.add(status) : this.#usual.set(kind, new Set([status]));
  }

  #confirmed(one: OpenRequest, ended: EndedEntry): void {
    const { kind, request, about = "", company, member } = one.sent;
    const { at, server, record } = ended;
    const id = record?.id ?? "";
    const version = versionOfStep(kind) ?? (kind === "customer.change" ? (record?.version ?? 0) : 1);
    const change = { request, version, at, server, member };
    this.#rows.checked("each answer is about the right record");
    // The sender may choose the ID of a new customer. For an invoice, `about` is its project.
    const isNamed = kind.startsWith("customer.") && kind !== "customer.search" && about !== "";
    if (isNamed && id !== about) {
      this.#rows.wrong("each answer is about the right record", at, `${kind} ${request}: the answer has ${id}`);
      return;
    }
    switch (kind) {
      case "customer.create":
        this.#records.made(id, "customer", change, { ...(company !== undefined && { company }) });
        break;
      case "project.create":
        this.#records.made(id, "project", change, { ...(company !== undefined && { company }) });
        break;
      case "invoice.create":
        this.#records.made(id, "invoice", change, { project: about, ...(company !== undefined && { company }) });
        break;
      case "customer.change":
      case "invoice.send":
      case "invoice.pay":
        this.#records.changed(about, change);
        break;
      case "invoice.billLater":
        this.#records.billed(about, request, at);
        this.#work.billed(about, request, at);
        return;
      case "customer.read":
        this.#compareRead(one, ended);
        return;
      case "customer.search":
        return;
    }
    if (kind === "invoice.pay") {
      this.#work.paid(about, request, at);
    }
    this.#compareLost(one, kind.endsWith(".create") ? id : about, version);
  }

  #compareRead({ sent: { request, about = "" }, seen }: OpenRequest, { at, server, record }: EndedEntry): void {
    const row = "who saved something reads it everywhere";
    const atLeast = seen?.atLeast ?? 1;
    const atMost = this.#records.mostNow(about);
    const version = record?.version ?? 0;
    this.#rows.checked(row);
    if (version < atLeast || version > atMost) {
      const what = `${request} read version ${version} of ${about}, and it was between ${atLeast} and ${atMost}`;
      this.#rows.wrong(row, at, what);
    }
    if (seen !== undefined && seen.server !== "" && seen.server !== server) {
      this.hits.readElsewhere += 1;
    }
  }

  /** The first attempt that heard nothing, or that nobody knows what became of it. */
  #compareLost({ sent: { kind, request }, attempts }: OpenRequest, record: string, version: number): void {
    const index = attempts.findIndex(({ fault, ended }) => fault !== undefined && ended?.code !== busy);
    const [broken, next] = [attempts[index], attempts[index + 1]];
    if (broken?.ended === undefined || next === undefined) {
      return;
    }
    const lost: LostAnswer = {
      request,
      kind,
      endedAt: broken.ended.at,
      nextAt: next.sentAt,
      savesLate: attempts.some(({ fault }) => fault?.savesLate === true),
    };
    this.lost.add(record, version, lost);
  }

  #remember(request: string, at: number): void {
    this.#closed.set(request, at);
    // A map keeps the order, so the oldest ones come first.
    for (const [id, since] of this.#closed) {
      if (at - since <= longestMemory) {
        break;
      }
      this.#closed.delete(id);
    }
  }
}
