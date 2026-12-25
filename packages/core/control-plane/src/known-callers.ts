// What a server remembers of a token or a sign-in, so that a request finds its queue for the database without asking it
// (RFC 64). It decides about the queue alone. Who asks and what they may do is read from the database each time.
import { createHash } from "node:crypto";

/** The queue of a workspace has its ID as its name. These two hold for all workspaces together. */
export const strangers = "strangers";
export const newSignIns = "new sign-ins";

export interface Caller {
  /** The whole secret, of a token or of a sign-in. Only its hash is kept. */
  readonly secret: string;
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
   */
  done(heard: Heard | undefined): void;
}
export interface KnownCallers {
  /**
   * As long as nothing is known of a secret here, one request with it asks at a time, and the others wait for what that
   * one hears. `signal` ends the waiting.
   */
  enter(caller: Caller, signal?: AbortSignal): Promise<Turn>;
}

const keptMs = 10 * 60_000;
const mostWorkspaces = 20;

interface Kept {
  /** Since when it is known that it counts nowhere. */
  endedAt?: number;
  /** What was heard last of each workspace. The one that was quiet longest comes first. */
  readonly workspaces: Map<string, { readonly counts: boolean; readonly at: number }>;
}

/** `most`: so many secrets. */
export function knownCallers(most = 100_000, now: () => number = () => performance.now()): KnownCallers {
  /** By hash. The one that was quiet longest comes first. */
  const kept = new Map<string, Kept>();
  /** Fulfilled when whoever asks for this secret has heard something, or nothing. */
  const asking = new Map<string, Promise<void>>();

  const isFresh = (at: number | undefined) => at !== undefined && now() - at < keptMs;
  /** Whether it counts here. Nothing: that is not known. */
  const knownOf = (hash: string, workspaceId: string): boolean | undefined => {
    const found = kept.get(hash);
    if (found === undefined) {
      return undefined;
    }
    toEnd(kept, hash, found);
    if (isFresh(found.endedAt)) {
      return false;
    }
    const here = found.workspaces.get(workspaceId);
    return here !== undefined && isFresh(here.at) ? here.counts : undefined;
  };

  const keep = (hash: string, { workspaceId, seal }: Caller, heard: Heard) => {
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
      toEnd(found.workspaces, workspaceId, { counts: heard === "counts", at: now() });
      dropFirst(found.workspaces, mostWorkspaces);
    }
    toEnd(kept, hash, found);
    dropFirst(kept, most);
  };

  return {
    async enter(caller, signal) {
      const hash = createHash("sha256").update(caller.secret).digest("base64");
      for (;;) {
        signal?.throwIfAborted();
        const counts = knownOf(hash, caller.workspaceId);
        const other = counts === undefined ? asking.get(hash) : undefined;
        if (other === undefined) {
          const over = Promise.withResolvers<void>();
          const isFirst = counts === undefined;
          if (isFirst) {
            asking.set(hash, over.promise);
          }
          return {
            queue: queueOf(caller, counts),
            done(heard) {
              if (heard !== undefined) {
                keep(hash, caller, heard);
              }
              if (isFirst && asking.get(hash) === over.promise) {
                asking.delete(hash);
                over.resolve();
              }
            },
          };
        }
        await unlessAborted(other, signal);
      }
    },
  };
}

function queueOf({ workspaceId, seal }: Caller, counts: boolean | undefined): string {
  if (counts !== undefined) {
    return counts ? workspaceId : strangers;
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

async function unlessAborted(promise: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) {
    return promise;
  }
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const leave = () => reject(signal.reason);
  signal.addEventListener("abort", leave, { once: true });
  await Promise.race([promise, aborted]).finally(() => signal.removeEventListener("abort", leave));
}
