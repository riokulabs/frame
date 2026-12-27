// Writes the pages in site/reference/ that are made from the code: node scripts/reference/write.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeReference, pagesFolder } from "./reference.ts";

const root = join(import.meta.dirname, "../..");
const { pages, problems } = await makeReference(root);
for (const [path, page] of pages) {
  const file = join(root, pagesFolder, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, page);
}
console.log(`Wrote ${pages.size} pages.`);
for (const problem of problems) {
  console.error(problem);
}
process.exitCode = problems.length === 0 ? 0 : 1;
