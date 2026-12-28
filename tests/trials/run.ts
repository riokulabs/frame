// node tests/trials/run.ts killed-servers [--database=postgres] [--minutes=60] [--seed=4711] [--prove]
// node tests/trials/run.ts database [--database=postgres] [--minutes=60] [--seed=4711] [--prove]
// node tests/trials/run.ts processes [--database=postgres] [--rounds=3]
// node tests/trials/run.ts beside [--rounds=3]
// node tests/trials/run.ts earlier [--rounds=3] [--limit=10]
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { loadavg } from "node:os";
import { parseArgs } from "node:util";
import { measureBeside } from "./beside/trial.ts";
import { plantedFaults } from "./day/planted.ts";
import { type DayResult, runDay } from "./day/trial.ts";
import { measureEarlier } from "./earlier/trial.ts";
import { faults } from "./killed-servers/faults.ts";
import { runTrial, type TrialResult } from "./killed-servers/trial.ts";
import { measureProcesses } from "./processes/trial.ts";
import { repository } from "./support/app.ts";
import { type Engine, engines } from "./support/database.ts";

const usage = `node tests/trials/run.ts killed-servers [options]

  --database=postgres   one of ${engines.join(" and ")}. Without it, both, one after the other
  --minutes=60          how long people use the app. In less than an hour, too little is hit to show anything
  --seed=4711           the same servers are killed at the same times as in the trial that printed this number
  --prove               four short trials with a planted fault each. Every one has to be found

node tests/trials/run.ts database [options]

  Connections are cut, and the database is killed or away. The same options. An hour has all of it, and less only a part

node tests/trials/run.ts processes [options]

  --database=postgres   as above
  --rounds=3            how often 1, 2, 4 and 8 processes are measured. Nothing else may run on the computer meanwhile

node tests/trials/run.ts beside [--rounds=3]

  Our app beside Fastify and NestJS, on PostgreSQL. First, each has to show that it does the same. Nothing else may run on the
  computer meanwhile

node tests/trials/run.ts earlier [--rounds=3] [--limit=10]

  This code beside the commit in tests/trials/earlier/commit.ts. With a limit, it fails if some kind of request needs so many of 100
  more processor time`;

/** With how busy the computer is: other programs on it can make every answer slow. */
const report = (line: string) =>
  console.log(`${new Date().toISOString().slice(11, 19)}  ${line}  (load ${loadavg()[0]?.toFixed(1)})`);
let close = async () => {};
const onOpen = (how: () => Promise<void>) => {
  close = how;
};

function printed({ count, database, kills }: TrialResult): void {
  console.log(`\n${database}, ${kills} kills`);
  printedRows(count.rows);
  const { faults: met, ...hits } = count.hits;
  console.table({ ...hits, ...met });
  console.table(count.explained);
}

interface PrintedRow {
  readonly row: string;
  readonly checked: number;
  readonly wrong: number;
  readonly examples: readonly string[];
}

function printedRows(rows: readonly PrintedRow[]): void {
  console.table(rows.map(({ row, checked, wrong }) => ({ row, checked, wrong })));
  for (const { row, wrong, examples } of rows.filter((one) => one.wrong > 0)) {
    console.log(`${row}: ${wrong} wrong, such as\n  ${examples.join("\n  ")}`);
  }
}

function commitNow(): string {
  const git = (...args: readonly string[]) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8" });
  return (
    git("rev-parse", "HEAD").trim() +
    (git("status", "--porcelain") === "" ? "" : ", with changes that are in no commit")
  );
}

async function killServers(chosen: readonly Engine[], minutes: number, seed: number): Promise<boolean> {
  const results: string[] = [];
  let isPassed = true;
  for (const engine of chosen) {
    const result = await runTrial({ engine, minutes, seed, report, onOpen });
    printed(result);
    isPassed &&= result.count.result === "passed";
    results.push(`${result.database}: ${result.count.result}`);
    // Also when it passed, so that somebody else can count a good result once more.
    console.log(`The lists and the logs are in ${result.folder}`);
  }
  console.log(`\n${results.join(", ")}. ${minutes} minutes, seed ${seed}, commit ${commitNow()}`);
  return isPassed;
}

async function breakDatabases(chosen: readonly Engine[], minutes: number, seed: number): Promise<boolean> {
  const results: string[] = [];
  let isPassed = true;
  for (const engine of chosen) {
    const result = await runDay({ engine, minutes, seed, report, onOpen });
    printedDay(result);
    isPassed &&= result.count.result === "passed";
    results.push(`${result.database}: ${result.count.result}`);
  }
  console.log(`\n${results.join(", ")}. ${minutes} minutes, seed ${seed}, commit ${commitNow()}`);
  return isPassed;
}

function printedDay({ count, folder, database, savesWith, cuts, kills }: DayResult): void {
  console.log(`\n${database}, which saves with ${savesWith}`);
  printedRows(count.rows);
  console.table(cuts);
  console.table(kills);
  console.log(JSON.stringify(count.hits, undefined, 2));
  console.table(count.explained);
  console.log(`The lists and the logs are in ${folder}`);
}

/** Long enough for two kills, and for a job of a killed server to begin again. */
const minutesToProve = 5;

interface Proof {
  readonly fault: { readonly name: string; readonly row: string };
  readonly run: (
    engine: Engine,
  ) => Promise<{ readonly count: { rows: readonly PrintedRow[] }; readonly folder: string }>;
}

async function prove(chosen: readonly Engine[], proofs: readonly Proof[]): Promise<boolean> {
  let isProven = true;
  for (const engine of chosen) {
    for (const { fault, run } of proofs) {
      report(`planted: ${fault.name}`);
      const { count, folder } = await run(engine);
      const found = count.rows.filter(({ wrong }) => wrong > 0);
      const isFound = found.some(({ row }) => row === fault.row);
      isProven &&= isFound;
      const what = found.map(({ row, wrong }) => `${row} (${wrong})`).join("; ") || "nothing was found";
      report(`${isFound ? "ok    " : "FAILED"} ${engine}, ${fault.name}: ${what}`);
      console.log(`The lists and the logs are in ${folder}`);
    }
  }
  return isProven;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    report("stopping, and removing all containers of this trial");
    close().finally(() => process.exit(130));
  });
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    database: { type: "string" },
    minutes: { type: "string", default: "60" },
    seed: { type: "string", default: String(randomInt(1, 1_000_000)) },
    prove: { type: "boolean", default: false },
    rounds: { type: "string", default: "3" },
    limit: { type: "string" },
  },
});
const chosen = engines.filter((engine) => values.database === undefined || values.database === engine);
const [minutes, seed, rounds] = [values.minutes, values.seed, values.rounds].map(Number) as [number, number, number];
const isCount = (value: number) => Number.isInteger(value) && value > 0;
const proving = { minutes: minutesToProve, seed, report, onOpen };
const killing = faults.map((fault) => ({ fault, run: (engine: Engine) => runTrial({ ...proving, engine, fault }) }));
const breaking = plantedFaults.map((fault) => ({
  fault,
  run: (engine: Engine) => runDay({ ...proving, engine, fault }),
}));
const trials: Partial<Record<string, () => Promise<boolean>>> = {
  "killed-servers": () => (values.prove ? prove(chosen, killing) : killServers(chosen, minutes, seed)),
  database: () => (values.prove ? prove(chosen, breaking) : breakDatabases(chosen, minutes, seed)),
  async beside() {
    await measureBeside({ rounds, report, onOpen });
    console.log(`\ncommit ${commitNow()}`);
    return true;
  },
  async earlier() {
    const limit = values.limit === undefined ? {} : { limit: Number(values.limit) };
    const isPassed = await measureEarlier({ rounds, ...limit, report, onOpen });
    console.log(`\ncommit ${commitNow()}`);
    return isPassed;
  },
  async processes() {
    for (const engine of chosen) {
      await measureProcesses({ engine, rounds, report, onOpen });
    }
    console.log(`\ncommit ${commitNow()}`);
    return true;
  },
};
const trial = trials[positionals[0] ?? ""];
if (
  trial === undefined ||
  chosen.length === 0 ||
  !(minutes > 0) ||
  !Number.isInteger(seed) ||
  !isCount(rounds) ||
  Number.isNaN(Number(values.limit ?? 0))
) {
  console.log(usage);
  process.exitCode = 2;
} else {
  process.exitCode = (await trial()) ? 0 : 1;
}
