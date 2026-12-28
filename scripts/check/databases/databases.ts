// Runs each test file twice: against PostgreSQL and against MariaDB. One that compares them runs once, with both.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, fetchImage, indent } from "../containers/containers.ts";
import { image as proxyImage } from "../proxy/proxy.ts";
import { checkTestRun } from "../test-files/test-files.ts";
import {
  type Engine,
  type Kind,
  kinds,
  makeDatabase,
  type Running,
  removeDatabase,
  type Started,
  start,
  stop,
} from "./servers.ts";

export interface DatabaseCase {
  name: string;
  /** The folder that holds `file`. */
  root: string;
  file: string;
  seconds: number;
  /** How many of it run at once on each server. */
  copies: number;
  /** What has to be found on each server. Undefined: it passes. */
  problems: Record<Engine, string | undefined>;
}

export interface Settings {
  root: string;
  files: string[];
  /** podman, or what a test puts in its place. */
  program: string;
  /** For each file on each server. */
  seconds: number;
  /** A file that needs more on one server is named at the end. Nothing fails by it. */
  secondsToWarn: number;
  /** How long the list of times says that a file takes. A file that needs far more is named at the end too. */
  secondsListed: (file: string) => number;
  /** Such a file has the servers for itself. Of the others, two run at once. */
  runsAlone: (file: string) => boolean;
  /** For a server to answer. */
  secondsToStart: number;
  cases: DatabaseCase[];
  /** Servers that must not start. They show that this is noticed. */
  broken: BrokenServer[];
  report: (line: string) => void;
}

/** A server that must be refused, and for which reason: any other one, such as a fault of podman, proves nothing. */
export interface BrokenServer {
  name: string;
  kind: Kind;
  reason: RegExp;
}

/** How a file hears of its servers. */
interface Told {
  variables: NodeJS.ProcessEnv;
  remove: () => void;
}

interface FileRun {
  problem: string | undefined;
  note: string;
  output: string;
}
/** With the server, and how long the file took there. */
type TimedRun = FileRun & { engine: Engine; took: number };

/** A file that ends so compares the servers: it runs once, and its list has all of them. */
const comparing = ".both.db-test.ts";

/** Tells a file of ours its server in a variable. */
const asOurs = (server: object): Told => ({ variables: { TEST_DATABASE: JSON.stringify(server) }, remove: () => {} });

/**
 * Tells it to a test of an example as whoever copies the example has to: in a list that a variable names. It hears of no other
 * way, or it could come to depend on one that nobody else has.
 */
function asAuthor(servers: readonly object[]): Told {
  const folder = mkdtempSync(join(tmpdir(), "example-setups-"));
  const list = join(folder, "setups.json");
  writeFileSync(list, JSON.stringify(servers), { mode: 0o600 }); // It has the password.
  return {
    variables: { APP_TEST_SETUPS_FILE: list, TEST_DATABASE: undefined },
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}

/** Runs the file by itself, without the test runner, so that nothing of it goes on when it is stopped. */
async function runProcess({ variables, remove }: Told, root: string, file: string, seconds: number): Promise<FileRun> {
  const { code, output } = await call(process.execPath, ["--test-reporter=spec", file], {
    cwd: root,
    // The other variable would tell the file that a test runner reads its report.
    env: { ...process.env, ...variables, NODE_TEST_CONTEXT: undefined },
    timeout: seconds * 1000,
    killSignal: "SIGKILL",
  }).finally(remove);
  const { problems, note } = checkTestRun(output);
  if (code === null) {
    return { problem: `stopped after ${seconds} seconds`, note, output };
  }
  if (code !== 0) {
    return { problem: `exit code ${code}`, note, output };
  }
  return { problem: problems.length === 0 ? undefined : "no test ran in it", note, output };
}

type ToRun = Pick<DatabaseCase, "root" | "file" | "seconds">;

/** Runs the file with an empty database of its own on each of these servers. They are gone afterwards. */
async function runWith(
  { program }: Settings,
  servers: readonly Running[],
  { root, file, seconds }: ToRun,
  tell: (servers: readonly object[]) => Told,
): Promise<FileRun & { took: number }> {
  const made = await Promise.all(servers.map(async (server) => ({ server, ...(await makeDatabase(program, server)) })));
  const notMade = made.flatMap(({ problem }) => problem ?? []);
  const begun = performance.now();
  const run =
    notMade.length > 0
      ? { problem: "its database could not be made", note: "", output: notMade.join("\n") }
      : await runProcess(
          tell(made.map(({ server, name }) => ({ ...server.result, database: name }))),
          root,
          file,
          seconds,
        );
  const took = (performance.now() - begun) / 1000;
  const problems = [run.problem];
  const output = [run.output];
  for (const { server, name, problem } of made) {
    const left = problem === undefined ? await removeDatabase(program, server, name) : undefined;
    if (left !== undefined) {
      problems.push(`its database ${name} is left`);
      output.push(left);
    }
  }
  const all = problems.filter((one) => one !== undefined);
  return { ...run, took, problem: all.length === 0 ? undefined : all.join("; "), output: output.join("\n") };
}

async function runFile(settings: Settings, server: Running, one: ToRun): Promise<TimedRun> {
  const tell = one.file.startsWith("examples/") ? asAuthor : ([only = {}]: readonly object[]) => asOurs(only);
  return { engine: server.kind.engine, ...(await runWith(settings, [server], one, tell)) };
}

async function runCase(settings: Settings, servers: Running[], known: DatabaseCase): Promise<boolean> {
  const { name, copies, problems } = known;
  const { report } = settings;
  const all = Array.from({ length: copies }, () => servers).flat();
  const runs = await Promise.all(all.map((server) => runFile(settings, server, known)));
  let isRight = true;
  for (const { engine, problem, output } of runs) {
    if (problem !== problems[engine]) {
      isRight = false;
      report(`FAILED ${name}: on ${engine} expected "${problems[engine]}", got "${problem}"`);
      report(indent(output));
    }
  }
  if (isRight) {
    report(`ok     ${name}`);
  }
  return isRight;
}

/** The file counts only when tests ran and passed on every server. `slow` gets a line for each server that it is slow on. */
async function runTests(settings: Settings, servers: Running[], file: string, slow: string[]): Promise<boolean> {
  const { root, seconds, secondsToWarn, secondsListed, report } = settings;
  const one = { root, file, seconds };
  const runs = file.endsWith(comparing)
    ? [{ engine: "both", ...(await runWith(settings, servers, one, asAuthor)) }]
    : await Promise.all(servers.map((server) => runFile(settings, server, one)));
  const wrong = runs.filter(({ problem }) => problem !== undefined);
  for (const { engine, problem, output } of wrong) {
    report(`FAILED ${file}: on ${engine} ${problem}`);
    report(indent(output));
  }
  if (wrong.length === 0) {
    const notes = runs.map(({ engine, note, took }) => `${engine}: ${note}, ${Math.round(took)} s`);
    report(`ok     ${file} (${notes.join("; ")})`);
  }
  for (const { engine, took } of runs.filter((one) => one.took > secondsToWarn)) {
    slow.push(`SLOW   ${file}: ${took.toFixed(1)} seconds on ${engine}, and after ${seconds} it is stopped`);
  }
  // The machines of GitHub differ by about a half, and that alone says nothing.
  const [longest, listed] = [Math.max(...runs.map(({ took }) => took)), secondsListed(file)];
  if (longest > 2 * listed + 10) {
    report(
      `OLD    ${file}: ${Math.round(longest)} seconds, and the list says ${listed}. So the parts are uneven. ` +
        "Write the times anew: node scripts/check/databases/write-seconds.ts",
    );
  }
  return wrong.length === 0;
}

async function runBroken({ program, secondsToStart, report }: Settings, broken: BrokenServer): Promise<boolean> {
  const { name, kind, reason } = broken;
  const started = await start(program, kind, secondsToStart, report);
  const isGone = await stop(program, started);
  const { result } = started;
  const said = "problem" in result ? `${result.problem}\n${result.output}`.trim() : "it was accepted";
  if (isGone && reason.test(said)) {
    report(`ok     ${name}`);
    return true;
  }
  report(`FAILED ${name}: ${isGone ? `expected ${reason}, got:` : "its container is left"}`);
  report(indent(said));
  return false;
}

/** Gives the names of what failed. */
async function runAll(settings: Settings, started: Started[]): Promise<string[]> {
  const { cases, files, broken, report } = settings;
  const servers: Running[] = [];
  const failed: string[] = [];
  for (const { result, ...rest } of started) {
    if ("problem" in result) {
      const { engine } = rest.kind;
      report(`FAILED ${engine}: the server ${result.problem}`);
      report(indent(result.output));
      failed.push(engine);
    } else {
      servers.push({ ...rest, result });
    }
  }
  if (failed.length > 0) {
    return failed;
  }
  for (const known of cases) {
    if (!(await runCase(settings, servers, known))) {
      failed.push(known.name);
    }
  }
  for (const server of broken) {
    if (!(await runBroken(settings, server))) {
      failed.push(server.name);
    }
  }
  const slow: string[] = [];
  const alone = files.filter(settings.runsAlone);
  const others = files.filter((file) => !alone.includes(file));
  const runEach = async (left: string[]) => {
    for (let file = left.shift(); file !== undefined; file = left.shift()) {
      if (!(await runTests(settings, servers, file, slow))) {
        failed.push(file);
      }
    }
  };
  await Promise.all([runEach(others), runEach(others)]);
  await runEach(alone);
  if (slow.length > 0) {
    slow.forEach(report);
    report("       Split such a file, or let its tests share what they set up. Nothing fails by it.");
  }
  return failed;
}

/** Two files at once, each on both servers, and then those that run alone. The last line says how it ended. */
export async function testOnDatabases(settings: Settings): Promise<boolean> {
  const { program, files, report } = settings;
  // The proxy is for the tests that put one in front of an app: they have no time to fetch it themselves.
  for (const image of [...kinds.map((kind) => kind.image), proxyImage]) {
    const missing = await fetchImage(program, image, report);
    if (missing !== undefined) {
      report(`test:db FAILED: ${missing}`);
      return false;
    }
  }
  const started = await Promise.all(kinds.map((kind) => start(program, kind, settings.secondsToStart, report)));
  let failed: string[] = [];
  try {
    failed = await runAll(settings, started);
  } finally {
    const gone = await Promise.all(started.map((entry) => stop(program, entry)));
    failed.push(...started.filter((_, index) => !gone[index]).map(({ name }) => `${name} is left`));
  }
  if (failed.length > 0) {
    report(`test:db FAILED: ${failed.join(", ")}`);
  } else {
    report(`test:db passed${files.length === 0 ? ": none, no file ends in .db-test.ts" : ""}`);
  }
  return failed.length === 0;
}
