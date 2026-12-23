// Reads the schema files of an app or a plugin (RFC 13 rules 1 to 32).
import type { Json } from "@unpublished/contracts";
import type { SchemaProblem } from "../problem.ts";
import { type ReadOutcome, versionOf } from "../version.ts";
import { findFiles } from "./find-files.ts";
import { readSchemaFile } from "./read-file.ts";

/** Gives one version of the files in `schema/` of this folder, or every problem in them. It changes no file. */
export async function readSchema(folder: string): Promise<ReadOutcome> {
  const { files, problems: misplaced } = await findFiles(folder);
  const problems: { file: string; problem: SchemaProblem }[] = [...misplaced];
  const contents: { file: string; content: Json }[] = [];
  // One after another: with all at once, the system could refuse to open so many.
  for (const file of files.sort()) {
    const read = await readSchemaFile(folder, file);
    if (read.ok) {
      contents.push({ file, content: read.content });
      continue;
    }
    // No spread into push(): a file can have more mistakes than a call can have arguments.
    for (const problem of read.problems) {
      problems.push({ file, problem });
    }
  }
  if (problems.length > 0) {
    // The sort keeps the order inside a file.
    problems.sort((a, b) => (a.file === b.file ? 0 : a.file < b.file ? -1 : 1));
    return { ok: false, problems: problems.map(({ problem }) => problem) };
  }
  return { ok: true, version: versionOf(contents) };
}
