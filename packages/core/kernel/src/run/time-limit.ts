// Waits for code of a plugin, but only for so long.
import type { StopClock } from "./stop-clock.ts";

export type Finished = { how: "done" } | { how: "late" } | { how: "cut off" } | { how: "threw"; error: unknown };

/**
 * Calls `work` at once and never throws. It is late after its own time, and cut off when the time for the whole stop is
 * over. The time is measured, because code that never pauses holds up every timer.
 */
export async function withinTime(work: () => unknown, limitMs: number, clock: StopClock): Promise<Finished> {
  const started = performance.now();
  const limit = Promise.withResolvers<Finished>();
  const timer = setTimeout(() => limit.resolve({ how: "late" }), limitMs);
  const finish = async (): Promise<Finished> => {
    try {
      await work();
    } catch (error) {
      return { how: "threw", error };
    }
    if (clock.isOver) {
      return { how: "cut off" };
    }
    return { how: performance.now() - started > limitMs ? "late" : "done" };
  };
  const cut = clock.over.then((): Finished => ({ how: "cut off" }));
  const finished = await Promise.race([finish(), limit.promise, cut]);
  clearTimeout(timer);
  return finished;
}
