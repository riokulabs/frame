// node scripts/check/databases/write-seconds.ts
// Reads how long each file of test:db took in the last runs of the merge queue, and writes that into seconds.ts. It needs "gh", signed in.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { usualSeconds } from "./seconds.ts";

/** The machines of GitHub are not equally fast, so one run says little. */
const runs = 8;
/** A quicker file counts as `usualSeconds`. */
const leastSeconds = usualSeconds + 1;
const list = join(import.meta.dirname, "seconds.ts");

const ask = (path: string, ...more: readonly string[]) =>
  execFileSync("gh", ["api", `repos/{owner}/{repo}/actions/${path}`, ...more], {
    encoding: "utf8",
    maxBuffer: 2 ** 28,
    cwd: import.meta.dirname,
  });
const idsFrom = (path: string, filter: string) => ask(path, "--jq", filter).split("\n").filter(Boolean);

/** From the end of the file before, because its databases are made and removed in that time too. */
function secondsIn(log: string): [file: string, seconds: number][] {
  const found: [string, number][] = [];
  let before: number | undefined;
  for (const [, at = "", file = "", took = ""] of log.matchAll(/^(\S+Z) ok {5}(\S+\.ts) \(.*?(\d+) s\)$/gmu)) {
    const end = Date.parse(at);
    // The first one has waited for its servers.
    found.push([file, before === undefined ? Number(took) : (end - before) / 1000]);
    before = end;
  }
  return found;
}

const queue = "workflows/ci.yml/runs?event=merge_group&status=success";
const jobsOf = (run: string) =>
  idsFrom(`runs/${run}/jobs?per_page=100`, '.jobs[] | select(.name | startswith("databases")) | .id');
const all = Map.groupBy(
  idsFrom(`${queue}&per_page=${runs}`, ".workflow_runs[].id")
    .flatMap(jobsOf)
    .flatMap((job) => secondsIn(ask(`jobs/${job}/logs`))),
  ([file]) => file,
);
if (all.size === 0) {
  throw new Error(`The last ${runs} runs of the merge queue tested nothing on a database. Try again after the next one.`);
}
const lines = [...all]
  .map(([file, times]) => {
    const sorted = times.map(([, seconds]) => seconds).sort((one, other) => one - other);
    return [file, Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0)] as const;
  })
  .filter(([file, seconds]) => seconds >= leastSeconds && existsSync(join(import.meta.dirname, "../../..", file)))
  .sort(([one], [other]) => (one < other ? -1 : 1))
  .map(([file, seconds]) => `  ${JSON.stringify(file)}: ${seconds},\n`);
const text = readFileSync(list, "utf8");
const begin = "string, number>> = {\n";
writeFileSync(list, `${text.slice(0, text.indexOf(begin) + begin.length)}${lines.join("")}};\n`);
console.log(`${lines.length} of ${all.size} files take ${leastSeconds} seconds or more.`);
