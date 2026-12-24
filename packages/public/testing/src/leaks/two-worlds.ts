// Runs both worlds of a leak test, each in a process and a database of its own (RFC 33 rules 34, 37 and 38).
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { endOf, errorIn, type OutsideCall, startGuarded } from "../guard/guard.ts";
import { type Job, jobVariable, type Told } from "./told.ts";

/** Where the databases are made. */
export interface Server {
  readonly environment: NodeJS.ProcessEnv;
  /** Removes what a process with this mark left on the server. */
  readonly clean: (mark: string) => Promise<void>;
}
export type Round = Omit<Job, "out" | "script">;
/** `at` is the action that ran, or empty. */
export interface Lost {
  readonly at: string;
  readonly owner: string;
  readonly why: string;
}
interface OneWorld {
  readonly told: readonly Told[];
  /** It ended before it was over. */
  readonly lost?: Lost;
  readonly outside: readonly OutsideCall[];
}
export interface BothWorlds {
  readonly full: OneWorld;
  readonly empty: OneWorld;
}

const file = fileURLToPath(new URL(`world${extname(import.meta.url)}`, import.meta.url));
/** For the start of the app, and beside the time of a request, so that the process can say itself that it had no answer. */
const more = 20_000;

function actionIn(line: string): Omit<Lost, "why"> | undefined {
  try {
    const { at, owner }: { readonly at?: unknown; readonly owner?: unknown } = JSON.parse(line) ?? {};
    return typeof at === "string" && typeof owner === "string" ? { at, owner } : undefined;
  } catch {
    return undefined; // The code under test can write there too.
  }
}

async function runWorld(job: Job, { environment, clean }: Server): Promise<OneWorld> {
  const mark = randomBytes(4).toString("hex");
  // One that this process has, when it is a test itself, would change what the other tells.
  const { NODE_TEST_CONTEXT: _, ...env } = environment;
  let running = { at: "", owner: "" };
  let isLate = false;
  let timer: NodeJS.Timeout | undefined;
  const started = startGuarded(
    file,
    { ...env, APP_TEST_RUN: mark, [jobVariable]: JSON.stringify(job) },
    {
      hear(line) {
        const action = actionIn(line);
        if (action !== undefined) {
          running = action;
          wait();
        }
      },
    },
  );
  function wait(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      isLate = true;
      started.child.kill("SIGKILL");
    }, job.limitMs + more);
  }
  wait();
  const { outside, code, errors } = await endOf(started);
  clearTimeout(timer);
  const lines = existsSync(job.out) ? readFileSync(job.out, "utf8").split("\n") : [];
  // The last line can be cut when the process was ended.
  const told = lines.slice(0, -1).map((line): Told => JSON.parse(line));
  if (told.some((one) => "over" in one || "refused" in one)) {
    return { told, outside };
  }
  await clean(mark).catch(() => {}); // The next run after 24 hours removes it. What was found stays found.
  // The process ends by itself, and in order, when a request had no answer.
  const error = errorIn(errors);
  const why = isLate || code === 0 ? "no answer" : `its process ended${error === "" ? "" : ` with ${error}`}`;
  return { told, outside, lost: { ...running, why } };
}

/** First the full one, because the empty one is asked the same. */
export async function runBoth(round: Round, server: Server): Promise<BothWorlds> {
  const folder = await mkdtemp(join(tmpdir(), "test-leaks-"));
  try {
    const script = join(folder, "full");
    const full = await runWorld({ ...round, out: script }, server);
    const isWhole = full.told.some((one) => "over" in one);
    const empty = isWhole
      ? await runWorld({ ...round, script, out: join(folder, "empty") }, server)
      : { told: [], outside: [] };
    return { full, empty };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
