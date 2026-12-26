// What a server remembers of a token or a sign-in, so that a request finds its queue for the database without asking it
// (RFC 64). It decides about the queue alone. Who asks and what they may do is read from the database each time.
import { createHash } from "node:crypto";
import { newSignIns, strangers } from "@unpublished/database";

export interface Caller {
  /** The whole secret, of a token or of a sign-in. Only its hash is kept. */
  readonly secret: string;
  /**
   * That of the seal of a token. For a sign-in it is how the request names one, because nobody has looked for it yet. The
   * same text means the same workspace, until the name belongs to another one.
   */
  readonly workspaceId: string;
  /** What a seal says that this app made. A sign-in from before there were seals has none. */
  readonly seal: "token" | "sign-in" | "none";
}
/** `ended`: it counts nowhere any more. `not here`: only not in this workspace. */
export type Heard = "counts" | "not here" | "ended";

export interface Turn {
  readonly queue: string;
  /**
   * Call it always, once the database has answered or will not. Without an answer, the next one with this secret asks.
   * `company` is the ID of the workspace, if that is not the `workspaceId` of the caller.
   */
  done(heard: Heard | undefined, company?: string): void;
  /** Absent: nothing was known here, so this request asks. */
  readonly remembered?: Remembered;
}
export interface Remembered {
  readonly counts: boolean;
  /** Which workspace it was. Absent: there was none. */
  readonly company?: string | undefined;
  /** It counts nowhere any more, whatever its names mean. */
  readonly hasEnded?: true;
}
export interface KnownCallers {
  /** In which queue a request will stand, and how many with the same secret wait before it. It changes nothing. */
  lineOf(caller: Caller): { readonly queue: string; readonly waiting: number };
  /**
   * As long as nothing is known of a secret here, one request with it asks at a time, and the others wait for what that
   * one hears. `signal` ends the waiting, and after 2 seconds it rejects with `WaitedTooLong`.
   */
  enter(caller: Caller, signal?: AbortSignal): Promise<Turn>;
  /** Its names mean another workspace by now. Does nothing if somebody has heard something new since. */
  forget(caller: Caller, before: Remembered): void;
}

/** It is refused like whoever gets no connection. */
export class WaitedTooLong extends Error {}

/** As long as the pool lets somebody wait, who counts this time as part of its own. */
const longestMs = 2000;
const keptMs = 10 * 60_000;
const mostWorkspaces = 20;

interface Kept {
  /** Since when it is known that it counts nowhere. */
  endedAt?: number;
  /** What was heard last of each workspace. The one that was quiet longest comes first. */
  readonly workspaces: Map<string, Remembered & { readonly at: number }>;
}

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("base64");

/** `most`: so many secrets. */
export function knownCallers(most = 100_000, now: () => number = () => performance.now()): KnownCallers {
  /** By hash. The one that was quiet longest comes first. */
  const kept = new Map<string, Kept>();
  /** The secrets for which somebody asks now, and who waits for that. */
  const asking = new Map<string, Waiting>();

  const isFresh = (at: number | undefined) => at !== undefined && now() - at < keptMs;
  /** Whether it counts here. Nothing: that is not known. */
  const knownOf = (hash: string, workspaceId: string): Remembered | undefined => {
    const found = kept.get(hash);
    if (found === undefined) {
      return undefined;
    }
    toEnd(kept, hash, found);
    if (isFresh(found.endedAt)) {
      return { counts: false, hasEnded: true };
    }
    const here = found.workspaces.get(workspaceId);
    if (here === undefined || !isFresh(here.at)) {
      return undefined;
    }
    toEnd(found.workspaces, workspaceId, here);
    return here;
  };

  const keep = (hash: string, { workspaceId, seal }: Caller, heard: Heard, company: string | undefined) => {
    if (seal === "none" && heard !== "counts") {
      kept.delete(hash); // Anybody can invent such secrets, and they would push out the others.
      return;
    }
    const found: Kept = kept.get(hash) ?? { workspaces: new Map() };
    if (heard === "ended") {
      found.endedAt = now();
      found.workspaces.clear();
    } else {
      delete found.endedAt;
      toEnd(found.workspaces, workspaceId, {
        counts: heard === "counts",
        company,
        at: now(),
      });
      dropFirst(found.workspaces, mostWorkspaces);
    }
    toEnd(kept, hash, found);
    dropFirst(kept, most);
  };

  const goOn = (hash: string, workspaceId: string, heard: Heard | undefined) => {
    const waiting: Waiting = asking.get(hash) ?? new Map();
    // Of an invented secret nothing is kept, so there the next one has to ask as well.
    const isKept = knownOf(hash, workspaceId) !== undefined;
    const answered = heard === "ended" ? [...waiting.keys()] : [workspaceId];
    if (!wakeThose(waiting, isKept ? answered : [])) {
      asking.delete(hash);
    }
  };
  const turnOf = (hash: string, caller: Caller, known: Remembered | undefined, asks: boolean): Turn => {
    let isDone = false;
    return {
      queue: queueOf(caller, known),
      ...(known && { remembered: known }),
      done(heard, company = heard === "counts" ? caller.workspaceId : undefined) {
        if (isDone) {
          return;
        }
        isDone = true;
        if (heard !== undefined) {
          keep(hash, caller, heard, company);
        }
        if (asks) {
          goOn(hash, caller.workspaceId, heard);
        }
      },
    };
  };

  return {
    lineOf(caller) {
      const hash = hashOf(caller.secret);
      const waiting = [...(asking.get(hash)?.values() ?? [])].reduce((all, { size }) => all + size, 0);
      return { queue: queueOf(caller, knownOf(hash, caller.workspaceId)), waiting };
    },
    async enter(caller, signal) {
      signal?.throwIfAborted();
      const { secret, workspaceId } = caller;
      const hash = hashOf(secret);
      const known = knownOf(hash, workspaceId);
      if (known !== undefined) {
        return turnOf(hash, caller, known, false);
      }
      const waiting = asking.get(hash);
      if (waiting === undefined) {
        asking.set(hash, new Map());
        return turnOf(hash, caller, undefined, true);
      }
      const asks = (await waitIn(waiting, workspaceId, signal)) === "asks";
      return turnOf(hash, caller, asks ? undefined : knownOf(hash, workspaceId), asks);
    },
    forget({ secret, workspaceId }, before) {
      const workspaces = kept.get(hashOf(secret))?.workspaces;
      if (workspaces?.get(workspaceId)?.company === before.company) {
        workspaces?.delete(workspaceId);
      }
    },
  };
}

/** `asks`: it is this one's turn to ask the database. */
type Wake = (why: "known" | "asks") => void;
/** By workspace, because what is heard counts for one. */
type Waiting = Map<string, Set<Wake>>;

function waitIn(waiting: Waiting, workspaceId: string, signal: AbortSignal | undefined): Promise<"known" | "asks"> {
  const { promise, resolve, reject } = Promise.withResolvers<"known" | "asks">();
  const own = waiting.get(workspaceId) ?? new Set();
  waiting.set(workspaceId, own);
  own.add(resolve);
  const leave = () => {
    own.delete(resolve);
    if (own.size === 0 && waiting.get(workspaceId) === own) {
      waiting.delete(workspaceId);
    }
  };
  const aborted = () => {
    leave();
    reject(signal?.reason);
  };
  const late = setTimeout(() => {
    leave();
    reject(new WaitedTooLong("Another request with this sign-in or token has had no answer for 2 seconds."));
  }, longestMs);
  signal?.addEventListener("abort", aborted, { once: true });
  return promise.finally(() => {
    clearTimeout(late);
    signal?.removeEventListener("abort", aborted);
  });
}

/**
 * All who wait for one of these workspaces, and one more, who asks next. The others hear nothing: with thousands of them,
 * waking all each time would take seconds. Gives whether somebody asks.
 */
function wakeThose(waiting: Waiting, answered: readonly string[]): boolean {
  for (const wake of answered.flatMap((workspaceId) => takeAll(waiting, workspaceId))) {
    wake("known");
  }
  const next = takeFirst(waiting);
  next?.("asks");
  return next !== undefined;
}

function takeAll(waiting: Waiting, workspaceId: string): readonly Wake[] {
  const all = [...(waiting.get(workspaceId) ?? [])];
  waiting.delete(workspaceId);
  return all;
}

function takeFirst(waiting: Waiting): Wake | undefined {
  for (const [workspaceId, own] of waiting) {
    const [first] = own;
    if (first !== undefined) {
      own.delete(first);
      if (own.size === 0) {
        waiting.delete(workspaceId);
      }
      return first;
    }
  }
  return undefined;
}

function queueOf({ workspaceId, seal }: Caller, known: Remembered | undefined): string {
  if (known !== undefined) {
    return known.counts ? (known.company ?? workspaceId) : strangers;
  }
  return { token: workspaceId, "sign-in": newSignIns, none: strangers }[seal];
}

function toEnd<Value>(map: Map<string, Value>, key: string, value: Value): void {
  map.delete(key);
  map.set(key, value);
}

function dropFirst(map: Map<string, unknown>, most: number): void {
  const [first] = map.keys();
  if (map.size > most && first !== undefined) {
    map.delete(first);
  }
}
