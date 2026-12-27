// Reads the list of the sender: how each request ended, and which attempts a killed server explains.
import type { EndedEntry, SentEntry, ServerEntry, StoredState, TrialLists } from "../support/lists.ts";

/** Whoever sent a request may repeat it for this long. */
const longestRequest = 60_000;
const slowestAttempt = 5000;
/** From the kill of a server until it is ready again. */
const longestStart = 60_000;
const shortestPause = 1000;
/** How far the clock of an app may be from the one of this computer. It works out the time from that of the database. */
const clockDifference = 500;

export interface Kill {
  readonly server: string;
  readonly at: number;
  /** Infinity, if it never came back. */
  readonly readyAt: number;
}
interface Attempt {
  readonly sent: SentEntry;
  readonly ended?: EndedEntry;
  /** The server was dead for a part of the time. */
  readonly isExplained: boolean;
}
export interface TrialRequest extends Pick<SentEntry, "kind" | "about" | "expectsRefusal"> {
  readonly id: string;
  readonly attempts: readonly Attempt[];
  /** "open": nobody knows whether it was saved. */
  readonly outcome: "confirmed" | "refused" | "open";
  /** The last answer. */
  readonly last?: EndedEntry;
}

/** The first request is still running, or the app cannot tell: whoever asked has to ask again. */
const noOutcome = new Set(["request.in_progress", "system.outcome_unknown"]);

export function killsIn(servers: readonly ServerEntry[]): readonly Kill[] {
  return servers
    .filter(({ event }) => event === "killed")
    .map(({ server, at }) => {
      const ready = servers.find((one) => one.event === "ready" && one.server === server && one.at >= at);
      return { server, at, readyAt: ready?.at ?? Number.POSITIVE_INFINITY };
    });
}

/** A server that cannot start again would explain every failure from there on. */
export const serversThatStayedAway = (servers: readonly ServerEntry[]) =>
  killsIn(servers)
    .filter(({ at, readyAt }) => readyAt - at > longestStart)
    .map(({ server, at, readyAt }) =>
      readyAt === Number.POSITIVE_INFINITY
        ? `server ${server}, killed at ${at}, never was ready again`
        : `server ${server}, killed at ${at}, was ready only after ${readyAt - at} ms`,
    );

export function requestsIn({ requests, servers }: TrialLists): readonly TrialRequest[] {
  const kills = killsIn(servers);
  const ends = new Map<string, EndedEntry>();
  const attempts = new Map<string, SentEntry[]>();
  for (const entry of requests) {
    if (entry.event === "ended") {
      ends.set(attemptKey(entry), entry);
    } else {
      const earlier = attempts.get(entry.request);
      earlier ? earlier.push(entry) : attempts.set(entry.request, [entry]);
    }
  }
  return [...attempts].map(([id, all]) => requestFrom(id, all, ends, kills));
}

const attemptKey = ({ request, attempt }: Pick<SentEntry, "request" | "attempt">) => `${request} ${attempt}`;

function requestFrom(
  id: string,
  all: readonly SentEntry[],
  ends: ReadonlyMap<string, EndedEntry>,
  kills: readonly Kill[],
): TrialRequest {
  const [first] = all;
  if (first === undefined) {
    throw new TypeError(`The request ${id} has no attempt.`);
  }
  const attempts = all.map((sent): Attempt => {
    const ended = ends.get(attemptKey(sent));
    const isExplained =
      ended !== undefined &&
      kills.some(({ server, at, readyAt }) => server === ended.server && at <= ended.at && readyAt >= sent.at);
    return { sent, ...(ended && { ended }), isExplained };
  });
  const last = attempts.at(-1)?.ended;
  return {
    id,
    kind: first.kind,
    ...(first.about !== undefined && { about: first.about }),
    ...(first.expectsRefusal && { expectsRefusal: true }),
    attempts,
    outcome: outcomeOf(last),
    ...(last && { last }),
  };
}

function outcomeOf(ended: EndedEntry | undefined): TrialRequest["outcome"] {
  if (ended?.status === undefined || noOutcome.has(ended.code ?? "")) {
    return "open";
  }
  return ended.status < 400 ? "confirmed" : "refused";
}

export function requestsWithoutEnd(requests: readonly TrialRequest[]): string[] {
  return requests.flatMap(({ id, kind, outcome, expectsRefusal, attempts, last }) => {
    const what = `${kind} ${id}`;
    if (outcome === "open") {
      return [`${what} has no answer that says what became of it`];
    }
    // A failure of the server is no refusal, also where one was expected.
    const isRefusal = outcome === "refused" && (last?.status ?? 500) < 500;
    if (expectsRefusal ? !isRefusal : outcome === "refused") {
      return [`${what} was answered with ${last?.status} ${last?.code ?? ""}`.trim()];
    }
    const took = (last?.at ?? 0) - (attempts[0]?.sent.at ?? 0);
    return took > longestRequest ? [`${what} was answered only after ${took} ms`] : [];
  });
}

/** What failed or took too long at a server that lived the whole time. */
export function failuresOfLivingServers(requests: readonly TrialRequest[]): string[] {
  return requests.flatMap(({ id, kind, expectsRefusal = false, attempts }) =>
    attempts.flatMap((attempt, index) => {
      const { sent, ended, isExplained } = attempt;
      // The database may hold the change of a killed server for a while, so another one cannot say yet what became of it.
      const isWaiting = noOutcome.has(ended?.code ?? "") && attempts.slice(0, index).some((one) => one.isExplained);
      const failure = isExplained ? undefined : failureOf(attempt, expectsRefusal || isWaiting);
      return failure === undefined
        ? []
        : [`${kind} ${id}, attempt ${sent.attempt} at server ${ended?.server}: ${failure}`];
    }),
  );
}

/** How long it took counts for every answer. */
function failureOf({ sent, ended }: Attempt, isNoAllowed: boolean): string | undefined {
  if (ended === undefined) {
    return undefined; // Whether each request has an end is a question of its own.
  }
  if (ended.status === undefined) {
    return "no answer";
  }
  if (ended.status >= 400 && !isNoAllowed) {
    return `${ended.status} ${ended.code ?? ""}`.trim();
  }
  const took = ended.at - sent.at;
  return took > slowestAttempt ? `${took} ms` : undefined;
}

/** Mistakes of the trial itself. With one of these, the other rows prove nothing. */
export function mistakesInLists({ requests, stored }: TrialLists, read: readonly TrialRequest[]): string[] {
  const sent = new Set<string>();
  const ended = new Set<string>();
  const wrong: string[] = [];
  for (const entry of requests) {
    const known = entry.event === "sent" ? sent : ended;
    if (known.has(attemptKey(entry)) || (entry.event === "ended" && !sent.has(attemptKey(entry)))) {
      wrong.push(`${entry.request}, attempt ${entry.attempt}: "${entry.event}" stands there twice, or before "sent"`);
    }
    known.add(attemptKey(entry));
  }
  return [...wrong, ...attemptsOutOfOrder(read), ...changesAtOnce(read), ...changesOfNobody(stored, read)];
}

const attemptsOutOfOrder = (requests: readonly TrialRequest[]) =>
  requests.flatMap(({ id, attempts }) =>
    attempts.flatMap(({ sent }, index) => {
      const before = attempts[index - 1];
      const endedAt = before === undefined ? 0 : (before.ended?.at ?? Number.POSITIVE_INFINITY);
      const pause = before !== undefined && before.ended?.status === undefined ? shortestPause : 0;
      const isInOrder = sent.attempt === index + 1 && endedAt + pause <= sent.at;
      return isInOrder ? [] : [`${id}, attempt ${sent.attempt}: sent too soon after the one before it`];
    }),
  );

/** Otherwise nobody knows which of two changes is the last one. */
function changesAtOnce(requests: readonly TrialRequest[]): string[] {
  const changes = requests.filter(({ kind }) => kind === "customer.change");
  return [...Map.groupBy(changes, ({ about }) => about)].flatMap(([customer, all]) =>
    all.flatMap((one, index) => {
      const before = all[index - 1];
      const isAfter = before === undefined || (before.last?.at ?? 0) <= (one.attempts[0]?.sent.at ?? 0);
      return isAfter ? [] : [`${before.id} and ${one.id} change the customer ${customer} at the same time`];
    }),
  );
}

export interface BrokenRequest {
  readonly id: string;
  /** Which of its attempts has saved the change. Undefined: neither, by the times. */
  readonly saved: "the broken one" | "a later one" | undefined;
}

/** Changes that a killed server has broken off, and that were confirmed later. */
export function brokenRequests({ history }: StoredState, requests: readonly TrialRequest[]): readonly BrokenRequest[] {
  const savedAt = new Map(history.map(({ record, version, at }) => [`${record} ${version}`, at]));
  // A read answers with a record that somebody else has saved long before.
  const changes = requests.filter(({ kind }) => kind !== "customer.read");
  return changes.flatMap((one) => {
    const index = one.attempts.findIndex(({ ended, isExplained }) => isExplained && ended?.status === undefined);
    const [endedAt, next] = [one.attempts[index]?.ended?.at, one.attempts[index + 1]?.sent.at];
    const at = savedAt.get(savedVersionOf(one));
    if (one.outcome !== "confirmed" || endedAt === undefined || next === undefined || at === undefined) {
      return [];
    }
    const isLater = at >= next - clockDifference;
    return [
      { id: one.id, saved: at <= endedAt + clockDifference ? "the broken one" : isLater ? "a later one" : undefined },
    ];
  });
}

/** The entry of the history that a confirmed change has made. Nothing has this name if its answer names no record. */
function savedVersionOf({ kind, about, last }: Pick<TrialRequest, "kind" | "about" | "last">): string {
  const steps: Partial<Record<TrialRequest["kind"], number>> = { "invoice.send": 2, "invoice.pay": 3 };
  const version = steps[kind] ?? (kind === "customer.change" ? last?.record?.version : 1);
  return `${steps[kind] === undefined ? last?.record?.id : about} ${version}`;
}

const changesOfNobody = (stored: StoredState, requests: readonly TrialRequest[]) =>
  brokenRequests(stored, requests)
    .filter(({ saved }) => saved === undefined)
    .map(({ id }) => `${id} was saved after its broken attempt and before the next one`);
