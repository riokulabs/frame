// Runs each test file twice: against PostgreSQL and against MariaDB.
import { call, fetchImage, indent } from "../containers/containers.ts";
import { checkTestRun } from "../test-files/test-files.ts";
import { type Engine, type Kind, kinds, type Server, type Started, start, stop } from "./servers.ts";

export interface DatabaseCase {
  name: string;
  /** The folder that holds `file`. */
  root: string;
  file: string;
  seconds: number;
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

interface FileRun {
  problem: string | undefined;
  note: string;
  output: string;
}

/** Runs the file by itself, without the test runner, so that nothing of it goes on when it is stopped. */
async function runFile(server: Server, root: string, file: string, seconds: number): Promise<FileRun> {
  const { code, output } = await call(process.execPath, ["--test-reporter=spec", file], {
    cwd: root,
    // The other variable would tell the file that a test runner reads its report.
    env: { ...process.env, TEST_DATABASE: JSON.stringify(server), NODE_TEST_CONTEXT: undefined },
    timeout: seconds * 1000,
    killSignal: "SIGKILL",
  });
  const { problems, note } = checkTestRun(output);
  if (code === null) {
    return { problem: `stopped after ${seconds} seconds`, note, output };
  }
  if (code !== 0) {
    return { problem: `exit code ${code}`, note, output };
  }
  return { problem: problems.length === 0 ? undefined : "no test ran in it", note, output };
}

type Report = Settings["report"];

async function runCase(servers: Server[], { name, root, file, seconds, problems }: DatabaseCase, report: Report) {
  const runs = await Promise.all(servers.map((server) => runFile(server, root, file, seconds)));
  let isRight = true;
  for (const [index, { engine }] of servers.entries()) {
    const run = runs[index];
    if (run?.problem !== problems[engine]) {
      isRight = false;
      report(`FAILED ${name}: on ${engine} expected "${problems[engine]}", got "${run?.problem}"`);
      report(indent(run?.output ?? ""));
    }
  }
  if (isRight) {
    report(`ok     ${name}`);
  }
  return isRight;
}

/** The file counts only when tests ran and passed on every server. */
async function runTests(servers: Server[], { root, seconds, report }: Settings, file: string): Promise<boolean> {
  const runs = await Promise.all(
    servers.map(async (server) => ({ engine: server.engine, ...(await runFile(server, root, file, seconds)) })),
  );
  const wrong = runs.filter(({ problem }) => problem !== undefined);
  for (const { engine, problem, output } of wrong) {
    report(`FAILED ${file}: on ${engine} ${problem}`);
    report(indent(output));
  }
  if (wrong.length === 0) {
    report(`ok     ${file} (${runs.map(({ engine, note }) => `${engine}: ${note}`).join("; ")})`);
  }
  return wrong.length === 0;
}

async function runBroken({ program, secondsToStart, report }: Settings, broken: BrokenServer): Promise<boolean> {
  const { name, kind, reason } = broken;
  const started = await start(program, kind, secondsToStart);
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
  const servers: Server[] = [];
  const failed: string[] = [];
  for (const { engine, result } of started) {
    if ("problem" in result) {
      report(`FAILED ${engine}: the server ${result.problem}`);
      report(indent(result.output));
      failed.push(engine);
    } else {
      servers.push(result);
    }
  }
  if (failed.length > 0) {
    return failed;
  }
  for (const known of cases) {
    if (!(await runCase(servers, known, report))) {
      failed.push(known.name);
    }
  }
  for (const server of broken) {
    if (!(await runBroken(settings, server))) {
      failed.push(server.name);
    }
  }
  for (const file of files) {
    if (!(await runTests(servers, settings, file))) {
      failed.push(file);
    }
  }
  return failed;
}

/** One file after the other, on both servers at once. The last line says how it ended. */
export async function testOnDatabases(settings: Settings): Promise<boolean> {
  const { program, files, report } = settings;
  for (const { image } of kinds) {
    const missing = await fetchImage(program, image, report);
    if (missing !== undefined) {
      report(`test:db FAILED: ${missing}`);
      return false;
    }
  }
  const started = await Promise.all(kinds.map((kind) => start(program, kind, settings.secondsToStart)));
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
