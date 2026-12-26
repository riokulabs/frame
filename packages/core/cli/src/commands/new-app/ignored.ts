// Whether Git leaves the two files with passwords out (RFC 26 rule 55). No Git is started, and in doubt the answer is no: a
// wrong yes would publish the keys.
import { join } from "node:path";
import { readOrdinary } from "@unpublished/kernel";

const both = ".env*";
const files = [
  { name: ".env", covering: [".env", "/.env", both], line: ".env" },
  { name: ".env.tests.json", covering: [".env.*", "/.env.*", ".env.tests.json", both], line: ".env.*" },
];

/** As Git takes them: a space in front belongs to the name, and those at the end do not count. */
const linesOf = (text: string) =>
  text
    .replace(/^\uFEFF/, "")
    .split("\n")
    .map((line) => line.replace(/\r$/, "").replace(/ +$/, ""));

/** On macOS and Windows, capital and small letters are the same for Git. */
const plain = (text: string) => text.toUpperCase().toLowerCase();

/** A line with "!" that can take this file back. */
function takesBack(line: string, name: string): boolean {
  const [, taken] = /^!(.*)$/s.exec(line) ?? [];
  const last = taken?.replace(/\/+$/, "").split("/").at(-1) ?? "";
  return taken !== undefined && (/[*?[\\]/.test(taken) || plain(last) === name);
}

/** The last line that speaks of a file is the one that counts. */
function isCovered(lines: readonly string[], { name, covering }: (typeof files)[number]): boolean {
  const last = lines.findLast((line) => covering.includes(line) || takesBack(line, name));
  return last !== undefined && covering.includes(last);
}

/** What has to stand at the end of `.gitignore` in this folder. Nothing: Git leaves both files out. */
export async function linesToIgnore(folder: string): Promise<readonly string[]> {
  // Git does not follow a link here, so what stands behind one does not count.
  const read = await readOrdinary(join(folder, ".gitignore"), { mayBeLink: false });
  const lines = read.ok ? linesOf(new TextDecoder().decode(read.bytes)) : [];
  return files.filter((file) => !isCovered(lines, file)).map(({ line }) => line);
}
