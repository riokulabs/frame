// All pages that listen on one server: who watches the database for them, and when they are asked about (RFC 68 rules 14, 28,
// 39 and 42).
import { setImmediate } from "node:timers/promises";
import { type ListenerOptions, streamFor } from "./listener.ts";
import { makeWatcher, type WatcherOptions } from "./watcher.ts";

const minuteMs = 60_000;

export interface ListenIn extends Pick<ListenerOptions, "ask" | "failed"> {
  /** As the log names it. All its pages can have the same fault at once, and it is told once a minute. */
  readonly route: string;
}
export interface LiveUpdates {
  open(workspaceId: string, options: ListenIn): ReadableStream<Uint8Array>;
  /** Every page ends, and one that begins later ends at once: the server takes nothing new any more. */
  end(): void;
  /** From then on nothing is told. Fulfilled when nothing is asked any more. */
  stop(): Promise<void>;
}

type Work = () => Promise<void>;
interface UpdatesOptions extends WatcherOptions {
  /** Runs what belongs to no request, although one of them began it. */
  readonly outside: <T>(run: () => T) => T;
  /** Runs these together, in one company. */
  readonly look: (of: {
    readonly workspaceId: string;
    readonly works: readonly Work[];
    readonly signal: AbortSignal;
  }) => Promise<void>;
}

export function makeLiveUpdates({ outside, look, ...options }: UpdatesOptions): LiveUpdates {
  const watcher = makeWatcher(options);
  const stopping = new AbortController();
  let hasEnded = false;
  /** Of the pages that are open. */
  const ends = new Set<() => void>();
  /** By the company: what waits for its next look, and the looks until nothing waits. */
  const waiting = new Map<string, Work[]>();
  const running = new Map<string, Promise<void>>();
  /** By the route: when its last fault was told. */
  const told = new Map<string, number>();
  const isToTell = (route: string): boolean => {
    const now = performance.now();
    const last = told.get(route);
    const isDue = last === undefined || now - last >= minuteMs;
    if (isDue) {
      told.set(route, now);
    }
    return isDue;
  };
  const lookWhileSomebodyWaits = async (workspaceId: string) => {
    // Whoever hears of the same change comes in this turn of the event loop.
    await setImmediate();
    for (let works = waiting.get(workspaceId); works !== undefined; works = waiting.get(workspaceId)) {
      waiting.delete(workspaceId);
      await look({ workspaceId, works, signal: stopping.signal }).catch((error: unknown) => {
        if (!stopping.signal.aborted) {
          options.onFailure(error); // One that a stop breaks off is no fault.
        }
      });
    }
    running.delete(workspaceId);
  };
  const wait = (workspaceId: string, work: Work) => {
    const works = waiting.get(workspaceId) ?? [];
    works.push(work);
    waiting.set(workspaceId, works);
    if (!running.has(workspaceId)) {
      running.set(
        workspaceId,
        outside(() => lookWhileSomebodyWaits(workspaceId)),
      );
    }
  };
  return {
    open: (workspaceId, { ask, failed, route }) =>
      streamFor({
        ...{ ask, random: Math.random, isOver: () => hasEnded },
        began(end) {
          ends.add(end);
          return () => ends.delete(end);
        },
        failed: (error) => isToTell(route) && failed(error),
        watch: (heard) => outside(() => watcher.listen(workspaceId, heard)),
        inLine: async (work) =>
          new Promise((resolve) => {
            wait(workspaceId, () => work().finally(resolve));
          }),
      }),
    end() {
      hasEnded = true;
      for (const end of ends) {
        end();
      }
    },
    async stop() {
      stopping.abort();
      await watcher.stop();
      await Promise.all(running.values());
    },
  };
}
