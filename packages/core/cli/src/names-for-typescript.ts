// The names of the collections, for TypeScript (RFC 46), written by each command that has read the schema files anyway.
import { writeTypes } from "@unpublished/runtime";
import { asProblem, type Shown, shown } from "./answer.ts";

/** Gives a warning if they cannot be written: nothing else that a command does needs them. */
export async function writeNames(folder: string): Promise<Shown[]> {
  const outcome = await writeTypes(folder);
  return outcome.ok ? [] : outcome.problems.map(asProblem).map(shown);
}
