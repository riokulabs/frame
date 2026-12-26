// Which companies a running app serves, and how a request finds its own.
import { type By, makeFinder, WorkspaceError } from "@unpublished/control-plane";
import { type Database, directoryOn, queueOfNow, withPlace } from "@unpublished/database";
import { heardOfCaller } from "./queues.ts";

export interface Companies {
  readonly workspaces: "one" | "many";
  /** Nothing: there is no such company, or it is not open. Rejects with a `WorkspaceError` if nobody can say it now. */
  readonly find: (by: By) => Promise<{ readonly id: string } | undefined>;
}

/** The app has one, whatever a request calls it. */
export const onlyCompany = (id: string): Companies => ({
  workspaces: "one",
  find: async (by) => (by === "only" ? { id } : undefined),
});

/** Those of the list in the control database. */
export async function companiesOn(control: Database): Promise<Companies> {
  const finder = makeFinder({
    ...{ directory: await directoryOn(control), workspaces: "many", now: () => performance.now() },
    ...{ queue: queueOfNow, beside: withPlace },
  });
  return {
    workspaces: "many",
    async find(by) {
      const found = await finder.find(by);
      if (found === undefined) {
        heardOfCaller("not here"); // Whoever invents names waits with the strangers from now on.
      } else if (found.isolated) {
        throw new WorkspaceError(new Error("This release cannot open a database for one workspace alone."));
      }
      return found && { id: found.id };
    },
  };
}
