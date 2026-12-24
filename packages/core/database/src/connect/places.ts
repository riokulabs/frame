// Who waits for a connection, and in which order.

/** Lets `free` callers in at a time. The others wait, and go in as they came, or leave when their signal is aborted. */
export function placesFor(free: number) {
  const turns = new Set<() => void>();
  return {
    /** Throws the reason of `signal`. Whoever hears that has no place to give back. */
    async take(signal: AbortSignal) {
      signal.throwIfAborted();
      if (free > 0) {
        free -= 1;
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const leave = () => {
          turns.delete(enter);
          reject(signal.reason);
        };
        const enter = () => {
          signal.removeEventListener("abort", leave);
          resolve();
        };
        turns.add(enter);
        signal.addEventListener("abort", leave, { once: true });
      });
    },
    give() {
      const [next] = turns;
      if (next === undefined) {
        free += 1;
      } else {
        turns.delete(next);
        next();
      }
    },
  };
}
