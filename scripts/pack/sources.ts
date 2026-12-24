// The packages of the repository, as Git has them. So nothing gets into a package that somebody only left in a folder.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { withPublicNames } from "./names.ts";

export const root = join(import.meta.dirname, "../..");

export interface Manifest {
  readonly version: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}
export interface Source {
  readonly name: string;
  /** From the root. */
  readonly folder: string;
  readonly manifest: Manifest;
  /** From `src/` of the package. */
  readonly files: readonly string[];
}

/** Those below these folders, such as `packages/core`. */
export function sourcesIn(...groups: readonly string[]): Source[] {
  // A new file counts before it is committed. One that Git ignores does not.
  const list = [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    ...groups.map((group) => `:(glob)${group}/*/src/**`),
  ];
  const files = execFileSync("git", list, { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const byFolder = Map.groupBy(files, (file) => file.slice(0, file.indexOf("/src/")));
  return [...byFolder].map(([folder, own]) => ({
    name: folder.slice(folder.lastIndexOf("/") + 1),
    folder,
    manifest: JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8")),
    files: own.map((file) => file.slice(`${folder}/src/`.length)),
  }));
}

/** Copies our TypeScript, with the names that hold in the package. No line moves, so a source map fits both. */
export function copySources({ folder, files }: Source, to: string): void {
  for (const file of files) {
    const target = join(to, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, withPublicNames(readFileSync(join(root, folder, "src", file), "utf8")));
  }
}

/**
 * While a package is made, it finds the packages of others where Node.js and TypeScript look for them. `work` ends before the
 * links go.
 */
export async function withInstalled<T>(folder: string, sources: readonly Source[], work: () => Promise<T>): Promise<T> {
  const links = join(folder, "node_modules");
  const link = (path: string, installed: string) => {
    mkdirSync(dirname(join(links, path)), { recursive: true });
    if (!existsSync(join(links, path))) {
      symlinkSync(realpathSync(join(installed, path)), join(links, path));
    }
  };
  for (const source of sources) {
    const installed = join(root, source.folder, "node_modules");
    for (const path of globSync(["[!.@]*", "@*/*"], { cwd: installed, exclude: ["@unpublished"] })) {
      link(path, installed);
    }
  }
  link("@types/node", join(root, "node_modules")); // Every package may use the one of the root.
  try {
    return await work();
  } finally {
    rmSync(links, { recursive: true, force: true });
  }
}

/** The packages of others that these need, without `packedIn`. */
export function dependenciesOf(sources: readonly Source[], packedIn: readonly string[] = []): Record<string, string> {
  const all = sources
    .flatMap(({ manifest }) => Object.entries(manifest.dependencies ?? {}))
    .filter(([name]) => !name.startsWith("@unpublished/") && !packedIn.includes(name));
  const found = new Map(all);
  const other = all.find(([name, version]) => found.get(name) !== version);
  if (other !== undefined) {
    throw new Error(`Two of our packages name different versions of ${other[0]}. Write the same one in both.`);
  }
  return Object.fromEntries([...found].sort(([a], [b]) => a.localeCompare(b)));
}
