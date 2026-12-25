// What a request hears when the database of its workspace does not answer.
import { WorkspaceError } from "@unpublished/control-plane";
import { DatabaseError } from "@unpublished/database";

const away: readonly string[] = ["database.unavailable", "database.busy", "database.conflict", "database.too_slow"];

/** Whoever asks can only try again later. Any other error is a fault of the app or of the framework. */
export async function reached<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const isAway = error instanceof DatabaseError && away.includes(error.code);
    throw isAway ? new WorkspaceError(error) : error;
  }
}
