// Which files of test:db run without another one beside them on the same two servers.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** A neighbour makes everything slower, so a test of how long something takes would fail by chance. */
const measuresTime = /performance\.now|Date\.now\(\) ?[-<>]|[-<>] ?Date\.now\(\)/u;
/** Accounts, locks, connections and the list of databases belong to the whole server. */
const looksAtServer = new RegExp(
  [
    String.raw`pg_(?:stat_|locks|blocking|terminate|database\b)|SCHEMATA|processlist|innodb_trx`,
    String.raw`\bGLOBAL|\bKILL |SYSTEM SET|(?:CREATE|DROP) (?:ROLE|USER)`,
  ].join("|"),
  "u",
);

/** Looks at the file and at what it imports from beside it: such a question often stands in a helper. */
export function runsAlone(root: string, file: string): boolean {
  const seen = new Set([join(root, file)]);
  for (const path of seen) {
    const text = readFileSync(path, "utf8");
    if (measuresTime.test(text) || looksAtServer.test(text)) {
      return true;
    }
    for (const [, from = ""] of text.matchAll(/(?:from |import\()"(\.[^"]+\.ts)"/gu)) {
      const imported = join(dirname(path), from);
      // A test can hold the code of an app, whose imports stand nowhere here.
      if (/\/tests?\//u.test(imported) && existsSync(imported)) {
        seen.add(imported); // The loop comes to it as well.
      }
    }
  }
  return false;
}
