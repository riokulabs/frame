// Runs each test file in a container of its own: these tests send signals, end processes or are ended themselves.
import { type SpawnOptions, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { checkTestRun } from "../test-files/test-files.ts";

/** Node.js in the version of .node-version, on Debian. The first real case fails when the two differ. */
export const image = "docker.io/library/node@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214";

/** A file whose ending is known. It shows each time that a failure is noticed. */
export interface RealCase {
  name: string;
  /** The folder that holds `file`. */
  root: string;
  file: string;
  seconds: number;
  ends: Ending;
}

/** The exit code, or that the time was over. */
export type Ending = number | "stopped" | null;

export interface Settings {
  root: string;
  files: string[];
  /** podman, or what a test puts in its place. */
  program: string;
  /** For each file. */
  seconds: number;
  /** So many files run beside each other. */
  atOnce: number;
  cases: RealCase[];
  report: (line: string) => void;
}

export interface Called {
  code: number | null;
  output: string;
}

const mostOutput = 1_000_000;

/** Rejects when the program cannot be started. The code is null when a signal ended it, such as that of `timeout`. */
export function call(
  program: string,
  args: string[],
  options: Pick<SpawnOptions, "cwd" | "env" | "timeout" | "killSignal"> = {},
): Promise<Called> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", (text: string) => {
        output = (output + text).slice(-mostOutput);
      });
    }
    child.on("error", reject).on("close", (code) => resolve({ code, output: stripVTControlCharacters(output) }));
  });
}

const containerOptions = (name: string, root: string, seconds: number) => [
  "run",
  "--rm",
  ...["--name", name],
  // Ends the container when this program was killed and cannot do it.
  ...["--timeout", String(Math.ceil(seconds) + 10)],
  ...["--pull", "never"],
  ...["--cpus", "1"],
  ...["--memory", "512m"],
  ...["--memory-swap", "512m"],
  ...["--pids-limit", "256"],
  ...["--network", "none"],
  "--http-proxy=false",
  ...["--cap-drop", "all"],
  ...["--security-opt", "no-new-privileges"],
  "--read-only",
  ...["--volume", `${root}:/repository:ro`],
  ...["--workdir", "/repository"],
];

// The shell stays process 1. Linux ignores SIGKILL for that one, so a test that ends the test runner would pass.
// By its last word, in-container.ts knows that it is in such a container.
const command = ["sh", "-c", 'node --test --test-reporter=spec "$1"; exit $?', "container-test"];

async function runFile(program: string, root: string, file: string, seconds: number) {
  const name = `container-test-${randomUUID()}`;
  let isStopped = false;
  const timer = setTimeout(() => {
    isStopped = true;
    // By its name: other containers of this computer are none of our business. It ends the call below too.
    call(program, ["rm", "--force", "--ignore", "--time", "0", name]).catch(() => {});
  }, seconds * 1000);
  try {
    const { code, output } = await call(program, [...containerOptions(name, root, seconds), image, ...command, file]);
    return { name, output, ends: isStopped ? "stopped" : code } satisfies { ends: Ending; [key: string]: unknown };
  } finally {
    clearTimeout(timer);
  }
}

export const indent = (output: string) => output.trimEnd().replace(/^/gmu, "       ");

/** Undefined when the image is there. */
export async function fetchImage(
  program: string,
  image: string,
  report: Settings["report"],
): Promise<string | undefined> {
  try {
    if ((await call(program, ["image", "exists", image])).code !== 0) {
      const { code, output } = await call(program, ["pull", "--quiet", image]);
      if (code !== 0) {
        report(indent(output));
        return `cannot fetch ${image}`;
      }
    }
    return undefined;
  } catch {
    return "cannot start podman. Install it: these tests run in containers.";
  }
}

async function runCase(program: string, { name, root, file, seconds, ends }: RealCase, report: Settings["report"]) {
  const run = await runFile(program, root, file, seconds);
  const isLeft = (await call(program, ["container", "exists", run.name])).code !== 1;
  if (run.ends === ends && !isLeft) {
    report(`ok     ${name}`);
    return true;
  }
  report(`FAILED ${name}: expected ${ends}, got ${run.ends}${isLeft ? ", and its container is left" : ""}`);
  report(indent(run.output));
  return false;
}

async function runTests({ program, root, seconds, report }: Settings, file: string): Promise<boolean> {
  const { ends, output } = await runFile(program, root, file, seconds);
  const { problems, note } = checkTestRun(output);
  let problem: string | undefined;
  if (ends === "stopped") {
    problem = `stopped after ${seconds} seconds`;
  } else if (ends !== 0) {
    problem = `exit code ${ends}`;
  } else if (problems.length > 0) {
    problem = "no test ran in it";
  }
  if (problem === undefined) {
    report(`ok     ${file} (${note})`);
    return true;
  }
  report(`FAILED ${file}: ${problem}`);
  report(indent(output));
  return false;
}

/** The known cases come first and one after the other. The last line says how it ended. */
export async function testInContainers(settings: Settings): Promise<boolean> {
  const { program, files, atOnce, cases, report } = settings;
  const missing = await fetchImage(program, image, report);
  if (missing !== undefined) {
    report(`test:container FAILED: ${missing}`);
    return false;
  }
  const failed: string[] = [];
  for (const realCase of cases) {
    if (!(await runCase(program, realCase, report))) {
      failed.push(realCase.name);
    }
  }
  const waiting = files.values();
  const runNext = async () => {
    // All of them take their files from the same list.
    for (const file of waiting) {
      if (!(await runTests(settings, file))) {
        failed.push(file);
      }
    }
  };
  await Promise.all(Array.from({ length: atOnce }, runNext));
  if (failed.length > 0) {
    report(`test:container FAILED: ${failed.join(", ")}`);
  } else {
    report(
      `test:container passed${files.length === 0 ? ": none, tests/ holds no file that ends in .container.ts" : ""}`,
    );
  }
  return failed.length === 0;
}
