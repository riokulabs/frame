// A folder of somebody who writes an app or a plugin, and has nothing of the framework but `sdk`.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const compiler = join(dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))), "bin/tsc");
const options = [
  ...["--strict", "--pretty", "false", "--target", "es2024", "--module", "nodenext", "--types", ""],
  ...["--declaration", "--outDir", "dist", "--rewriteRelativeImportExtensions"],
];

export interface Author {
  readonly folder: string;
  /** Compiles as somebody who publishes a package: with its types, and without looking into ours. Gives the errors. */
  compile(names: readonly string[]): Promise<string[]>;
  remove(): Promise<void>;
}

export async function makeAuthor(files: Readonly<Record<string, string>>): Promise<Author> {
  const folder = await mkdtemp(join(tmpdir(), "sdk-"));
  await mkdir(join(folder, "node_modules/@unpublished"), { recursive: true });
  await symlink(join(import.meta.dirname, "../.."), join(folder, "node_modules/@unpublished/sdk"));
  await writeFile(join(folder, "package.json"), '{ "type": "module" }');
  await Promise.all(Object.entries(files).map(([name, code]) => writeFile(join(folder, name), code)));
  return {
    folder,
    compile: (names) =>
      new Promise((resolve) => {
        execFile(process.execPath, [compiler, ...options, ...names], { cwd: folder }, (_error, stdout) =>
          resolve(stdout.split("\n").filter((line) => /^\S/.test(line))),
        );
      }),
    remove: () => rm(folder, { recursive: true }),
  };
}
