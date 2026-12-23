// Waits for code of a plugin, but only for so long.

export type Finished = { how: "done" } | { how: "late" } | { how: "threw"; error: unknown };

/** Calls `work` at once and never throws. The time is measured, because code that never pauses holds up every timer. */
export async function withinTime(work: () => unknown, limitMs: number): Promise<Finished> {
  const started = performance.now();
  const isLate = () => performance.now() - started > limitMs;
  const limit = Promise.withResolvers<Finished>();
  const timer = setTimeout(() => limit.resolve({ how: "late" }), limitMs);
  const finish = async (): Promise<Finished> => {
    try {
      await work();
      return { how: isLate() ? "late" : "done" };
    } catch (error) {
      return { how: "threw", error };
    }
  };
  const finished = await Promise.race([finish(), limit.promise]);
  clearTimeout(timer);
  return finished;
}
