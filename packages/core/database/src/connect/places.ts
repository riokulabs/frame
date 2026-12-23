// Who waits for a connection, and in which order.

/** Lets `free` callers in at a time. The others wait, and go in as they came. */
export function placesFor(free: number) {
  const turns: (() => void)[] = [];
  return {
    async take() {
      if (free > 0) {
        free -= 1;
      } else {
        await new Promise<void>((resolve) => turns.push(resolve));
      }
    },
    give() {
      const next = turns.shift();
      if (next === undefined) {
        free += 1;
      } else {
        next();
      }
    },
  };
}
