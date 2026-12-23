// Writes the names of an app's collections into a file for TypeScript (RFC 46 rules 8 to 12).
import files, { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { shownPath } from "@unpublished/kernel";
import { typesOf } from "@unpublished/schema";
import { codeOf, withFile } from "./finished-file.ts";
import { type Prepared, readModel, type TypesProblem } from "./prepare/prepare.ts";

/** Nothing if an ordinary file with this text is not there. A link is none, whatever it leads to. */
async function oldText(path: string): Promise<string | undefined> {
  try {
    return (await lstat(path)).isFile() ? await readFile(path, "utf8") : undefined;
  } catch {
    return undefined; // Whether a new one can take its place shows when it is written.
  }
}

/** Makes the folder if nothing is there. Git then sees nothing of it. */
async function makeFolder(folder: string): Promise<void> {
  try {
    await mkdir(folder);
  } catch (error) {
    if (codeOf(error) !== "EEXIST") {
      throw error;
    }
    if (!(await lstat(folder)).isDirectory()) {
      throw new Error("it is no ordinary folder"); // A link could lead the text to a file elsewhere.
    }
    return;
  }
  await writeFile(join(folder, ".gitignore"), "*\n", { flag: "wx" });
}

/** Says whether it wrote. */
async function write(folder: string, text: string): Promise<boolean> {
  await makeFolder(folder);
  const path = join(folder, "app.d.ts");
  if ((await oldText(path)) === text) {
    return false;
  }
  await withFile(path, { text }, (finished) => files.rename(finished, path));
  return true;
}

/**
 * Writes `.types/app.d.ts` from the schema files, unless it has this text already. It runs no code of the app or of a
 * plugin. If the model has a problem, the file stays as it was.
 */
export async function writeTypes(appFolder: string): Promise<Prepared<{ readonly written: boolean }>> {
  const app = resolve(appFolder); // Once: the current folder may change in between.
  const read = await readModel(app);
  if (!read.ok) {
    return read;
  }
  const folder = join(app, ".types");
  try {
    return { ok: true, value: { written: await write(folder, typesOf(read.value.model)) } };
  } catch (error) {
    const problem: TypesProblem = {
      code: "app.types_not_written",
      message: `The names of the collections were not written for TypeScript: ${codeOf(error)}.`,
      where: [shownPath(folder)],
      fix: "remove what stands at .types, or let the app write there.",
    };
    return { ok: false, problems: [problem], notRun: [] };
  }
}
