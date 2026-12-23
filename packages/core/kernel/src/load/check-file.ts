// Looks at a file of code before it is run (RFC 9 rule 28).
import { readFile, realpath, stat } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** Node.js reads a package.json with a byte order mark too. */
const withoutMark = (text: string) => text.replace(/^\ufeff/u, "");

async function isEsModule(file: string): Promise<boolean> {
  if (file.endsWith(".mjs")) {
    return true;
  }
  if (file.endsWith(".cjs")) {
    return false; // Behind a link with another name.
  }
  const manifest = findPackageJSON(pathToFileURL(file));
  try {
    return manifest !== undefined && JSON.parse(withoutMark(await readFile(manifest, "utf8"))).type === "module";
  } catch {
    return false;
  }
}

export interface FileFault {
  readonly reason: "absent" | "outside" | "typescript" | "no_module";
  /** The path that was looked for. For a file outside, the place where it really is. */
  readonly path: string;
}

/** What keeps the file from being run at all, or undefined. Throws for a `package.json` that Node.js cannot read. */
export async function checkFile(folder: string, name: string): Promise<FileFault | undefined> {
  const path = join(folder, name);
  // Node.js follows links as well, and judges a file by the place where it really is.
  const file = await realpath(path).catch(() => undefined);
  if (file === undefined || !(await stat(file)).isFile()) {
    return { reason: "absent", path };
  }
  if (!file.startsWith(`${await realpath(folder)}${sep}`)) {
    return { reason: "outside", path: file };
  }
  if (file.endsWith(".ts") && file.split(sep).includes("node_modules")) {
    return { reason: "typescript", path };
  }
  return (await isEsModule(file)) ? undefined : { reason: "no_module", path };
}
