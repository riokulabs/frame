// The code beside the migrations of an app. Code of which no migration knows is refused: whoever wrote it believes that it runs.
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { safeText } from "@unpublished/contracts";
import type { FinishedMigration, MigrationProblem } from "./migration.ts";
import { hashOfCode } from "./record-code.ts";
import { codeFor } from "./write.ts";

const folderName = "migrations";
const nextName = "next";
const fileOf = (name: string) => `${folderName}/${safeText(name)}.ts`;

export type CodeTexts = ReadonlyMap<string, string>;

/** By the name of its migration. Without the folder, there is none. */
export async function readCodeTexts(
  folder: string,
): Promise<{ readonly texts: CodeTexts; readonly problems: readonly MigrationProblem[] }> {
  const all = await readdir(join(folder, folderName)).catch(() => []); // Whoever reads the migrations has said why.
  const names = all.filter((name) => /\.ts$/iu.test(name) && !/\.types\.ts$/iu.test(name) && !name.startsWith("."));
  const texts = new Map<string, string>();
  const problems: MigrationProblem[] = [];
  for (const file of names.sort()) {
    const name = file.slice(0, -".ts".length);
    try {
      const path = join(folder, folderName, file);
      if (!(await lstat(path)).isFile()) {
        throw new TypeError("This is no ordinary file.");
      }
      texts.set(name, new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)));
    } catch (error) {
      const { code = "it is no file with text" } = error as NodeJS.ErrnoException;
      const message = `This cannot be read (${code}).`;
      const fix = "Put an ordinary file with the code in its place.";
      problems.push({ code: "migration.invalid_file", message, where: [{ file: fileOf(name) }], fix });
    }
  }
  return { texts, problems };
}

/** Whether `finish` stopped after it had written this migration, and before the code had its new name. */
export function isHalfFinished({ name, migration }: FinishedMigration, nextCode: string | undefined): boolean {
  return nextCode !== undefined && hashOfCode(codeFor(name, nextCode)) === migration.code?.hash;
}

/** `mayCorrect` is for `finish`, which writes anew what a file says of its code. */
export function wrongCode(
  finished: readonly FinishedMigration[],
  texts: CodeTexts,
  { mayCorrect = false }: { readonly mayCorrect?: boolean } = {},
): MigrationProblem[] {
  const changed = (name: string, message: string, fix: string): MigrationProblem => ({
    code: "migration.changed",
    message,
    where: [{ file: fileOf(name) }],
    fix,
  });
  const withCode = new Set(finished.flatMap(({ name, migration }) => (migration.code === undefined ? [] : [name])));
  const foreign = [...texts.keys()].filter((name) => name !== nextName && !withCode.has(name));
  return [
    ...foreign.map((name) =>
      changed(
        name,
        "No finished migration knows this code, so it never ran.",
        "Take the file out. If its migration has run nowhere yet, plan it again with the code. If it has, fill the field with an action of the app.",
      ),
    ),
    ...finished.flatMap((one) => {
      const { name, migration } = one;
      const text = texts.get(name);
      if (
        migration.code === undefined ||
        (mayCorrect && (text !== undefined || isHalfFinished(one, texts.get(nextName))))
      ) {
        return [];
      }
      if (text === undefined) {
        return [changed(name, "The code of this migration is not there.", "Bring the file back from Git.")];
      }
      return hashOfCode(text) === migration.code.hash
        ? []
        : [
            changed(
              name,
              "The code of this migration was changed after it was finished.",
              'Bring the file back from Git. If you have corrected it, finish it again: "migrate finish".',
            ),
          ];
    }),
  ];
}
