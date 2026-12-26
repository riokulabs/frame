// For a test that counts what an app asks its database.
import { setTimeout as pause } from "node:timers/promises";

/**
 * Waits until the app sends nothing any more, and gives how many statements it has sent. Right after its start it asks for itself,
 * and it cleans its connection after an answer.
 */
export async function untilQuiet(statements: () => number): Promise<number> {
  for (let before = statements(); ; before = statements()) {
    await pause(100);
    if (statements() === before) {
      return before;
    }
  }
}
