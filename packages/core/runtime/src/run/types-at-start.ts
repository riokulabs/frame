// Writes the names for TypeScript at each start in development (RFC 46 rule 14).
import type { LoadedApp } from "@unpublished/contracts";
import type { AppProblem, TypesProblem } from "../prepare/prepare.ts";
import { writeTypes } from "../write-types.ts";

/** Gives a warning if the file cannot be written. An app runs without it. */
export async function writeTypesAtStart(
  appFolder: string,
  mode: LoadedApp["mode"] | undefined,
): Promise<readonly TypesProblem[]> {
  if (mode?.mode !== "development") {
    return [];
  }
  const outcome = await writeTypes(appFolder);
  // Any other problem is one of the model, and `prepareApp` has reported it.
  const isOfFile = (problem: AppProblem): problem is TypesProblem => problem.code === "app.types_not_written";
  return outcome.ok ? [] : outcome.problems.filter(isOfFile);
}
