// Lets a test go past the end of a limit without waiting.
import type { Tries } from "@unpublished/database";

/** Lets the time of all tries pass, by the clock of the database. */
export function passing() {
  const rows = new Map<string, string>();
  const lengths = new Set<number>();
  let own: Tries | undefined;
  return {
    lengths,
    between: (tries: Tries): Tries => {
      own = tries;
      return {
        ...tries,
        addTry: async (about, seconds) => {
          const id = await tries.addTry(about, seconds);
          rows.set(id, about);
          lengths.add(seconds);
          return id;
        },
      };
    },
    async pass() {
      for (const [id, about] of rows) {
        await own?.removeTry(id);
        await own?.addTry(about, -1);
      }
    },
  };
}
