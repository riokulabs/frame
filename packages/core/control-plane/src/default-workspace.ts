// The one workspace of an app that has a single customer: there from the first start (RFC 35 rules 6, 8 and 10).
import { randomUUIDv7 } from "node:crypto";
import type { Directory, ScheduleTimes } from "@unpublished/database";
import { defaultName, type FinderOptions, UnknownPlacementError } from "./find.ts";

export class ListElsewhereError extends Error {
  readonly code = "workspace.list_elsewhere";

  constructor() {
    super(
      "This database has workspaces, but no list of them: the app was switched to many workspaces before. " +
        "Set `workspaces` back to `many`.",
    );
    this.name = "ListElsewhereError";
  }
}

/**
 * Runs at each start, once the database fits and before the plugins start. It gives the ID, the same for all processes
 * that start at once. With `many` there is no such workspace, and nothing is asked.
 */
export async function makeDefaultWorkspace(
  directory: Pick<Directory, "find" | "addOnly">,
  workspaces: FinderOptions["workspaces"],
  times: ScheduleTimes,
): Promise<string | undefined> {
  if (workspaces === "many") {
    return undefined;
  }
  const before = await directory.find({ name: defaultName });
  if (before?.placement !== undefined) {
    throw new UnknownPlacementError(before);
  }
  if (before !== undefined) {
    return before.id;
  }
  const id = randomUUIDv7();
  const outcome = await directory.addOnly({ id, name: defaultName }, times);
  if (outcome === "elsewhere") {
    throw new ListElsewhereError();
  }
  // `there`: another process was faster, and this asks for its ID.
  return outcome === "added" ? id : makeDefaultWorkspace(directory, workspaces, times);
}
