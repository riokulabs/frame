// Makes a company in an app that serves many.
import { randomUUIDv7 } from "node:crypto";
import {
  addLocalRow,
  type Database,
  type Directory,
  type DirectoryRow,
  type ScheduleTimes,
} from "@unpublished/database";
import { isWorkspaceName, UnknownPlacementError, type Workspace } from "./find.ts";

type Refusal = "workspace.invalid_name" | "workspace.exists" | "workspace.unavailable";
export type CreateOutcome =
  | { readonly ok: true; readonly workspace: Workspace }
  | { readonly ok: false; readonly code: Refusal; readonly message: string };

const refused = (code: Refusal, message: string): CreateOutcome => ({ ok: false, code, message });

/**
 * Each step can be repeated: after a stop, the same name goes on with the row and the ID that are there. Until the last
 * step, nobody can open the company. `records` is the database with the records of all companies. `times` reads those of the
 * work at fixed times, which the company has from the same moment on.
 */
export async function createWorkspace(
  directory: Pick<Directory, "find" | "add" | "activate">,
  records: Database,
  name: string,
  times: ScheduleTimes,
): Promise<CreateOutcome> {
  if (!isWorkspaceName(name)) {
    return refused(
      "workspace.invalid_name",
      "The name of a workspace has small letters, digits and hyphens, begins with a letter, and has 63 characters at most.",
    );
  }
  const row = await begunRow(directory, name);
  if (row.placement !== undefined) {
    return refused("workspace.unavailable", new UnknownPlacementError(row).message);
  }
  if (row.database !== undefined) {
    return refused(
      "workspace.unavailable",
      `The workspace "${name}" has a database of its own, which this release cannot make.`,
    );
  }
  if (row.state !== "provisioning") {
    return refused("workspace.exists", `There is a workspace "${name}" already.`);
  }
  await addLocalRow(records, row.id, times);
  await directory.activate(row.id);
  return { ok: true, workspace: { id: row.id, name, isolated: false, state: "active" } };
}

/** The new row, or the one that has this name already. */
async function begunRow(directory: Pick<Directory, "find" | "add">, name: string): Promise<DirectoryRow> {
  const row = { id: randomUUIDv7(), name, state: "provisioning", epoch: 1 } as const;
  if ((await directory.add(row)) === "added") {
    return row;
  }
  const before = await directory.find({ name });
  if (before === undefined) {
    throw new Error("The name of this workspace is taken, but the list does not have it.");
  }
  return before;
}
