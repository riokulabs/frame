// Reads the list of the sender: how each request ended, and which attempts a killed server explains.
import type { EndedEntry, SentEntry, ServerEntry, TrialLists } from "../support/lists.ts";

/** Whoever sent a request may repeat it for this long. */
const longestRequest = 60_000;
const slowestAttempt = 5000;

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
  return requests.flatMap(({ id, kind, expectsRefusal, attempts }) =>
    attempts.flatMap(({ sent, ended, isExplained }) => {
      if (ended === undefined || isExplained) {
        return [];
      }
      const what = `${kind} ${id}, attempt ${sent.attempt} at server ${ended.server}`;
      if (ended.status === undefined) {
        return [`${what}: no answer`];
      }
      if (ended.status >= 400 && !expectsRefusal) {
        return [`${what}: ${ended.status} ${ended.code ?? ""}`.trim()];
      }
      const took = ended.at - sent.at;
      return took > slowestAttempt ? [`${what}: ${took} ms`] : [];
    }),
  );
}

/** Mistakes of the trial itself. With one of these, the other rows prove nothing. */
export function mistakesInLists({ requests }: TrialLists, read: readonly TrialRequest[]): string[] {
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
  return [...wrong, ...attemptsOutOfOrder(read), ...changesAtOnce(read)];
}

const attemptsOutOfOrder = (requests: readonly TrialRequest[]) =>
  requests.flatMap(({ id, attempts }) =>
    attempts.flatMap(({ sent }, index) => {
      const before = attempts[index - 1];
      const isInOrder =
        sent.attempt === index + 1 &&
        (before === undefined || (before.ended?.at ?? Number.POSITIVE_INFINITY) <= sent.at);
      return isInOrder ? [] : [`${id}, attempt ${sent.attempt}: sent before the one before it had ended`];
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
