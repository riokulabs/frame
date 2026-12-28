// Measures the code of today beside an earlier commit of its own: the same app, computer and callers, in turns. So a change that makes
// requests slower is seen the next night, and not weeks later.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { type Kind, kinds } from "../processes/callers.ts";
import { removeApp, repository } from "../support/app.ts";
import { type Container, TrialContainers } from "../support/containers.ts";
import { startDatabase, type TrialDatabase } from "../support/database.ts";
import { measureKind, startLoad, startServer } from "../support/load.ts";
import { middle, placeOf, processorsInHalves, secret } from "../support/measuring.ts";
import { folderOfTrials } from "../support/servers.ts";
import {
  copyFromBefore,
  copyTentApp,
  databasesOfTentApp,
  environmentOfTentApp,
  keepAsBefore,
  prepareTentApp,
  serverOfTentApp,
} from "../support/tent-app.ts";
import { earlier } from "./commit.ts";

/** Few enough for a small computer, where more would only wait. */
const [people, connections] = [32, 10];
const seconds = 10;

export interface EarlierOptions {
  readonly rounds: number;
  /** Of 100. Without it, the numbers are only printed. */
  readonly limit?: number;
  readonly report: (line: string) => void;
  readonly onOpen: (close: () => Promise<void>) => void;
}
type Version = "today" | "earlier";
interface MeasuredKind {
  readonly version: Version;
  readonly kind: Kind;
  readonly processorTime: number;
}

/** Whether no kind of request needs so much more processor time than `limit` allows. */
export async function measureEarlier({ rounds, limit, report, onOpen }: EarlierOptions): Promise<boolean> {
  const folder = join(folderOfTrials, `earlier-${randomBytes(4).toString("hex")}`);
  const code = join(folder, "code");
  const sides: MeasuredVersion[] = [];
  const close = async () => {
    for (const side of sides) {
      await side.close();
    }
    removeApp(folder);
    execFileSync("git", ["-C", repository, "worktree", "prune"]);
  };
  refuseUnlessOnMain(earlier.commit);
  mkdirSync(folder, { recursive: true });
  onOpen(close);
  try {
    // The app of the earlier version has to stand in its code, or Node.js finds the packages of today.
    sides.push(new MeasuredVersion("today", repository, join(folder, "app")));
    sides.push(new MeasuredVersion("earlier", code, join(code, "dist/trials/app")));
    try {
      build(code);
      report(`Built ${earlier.commit}`);
    } catch (error) {
      throw notComparable(error);
    }
    for (const side of sides) {
      await side.prepare().catch((error) => {
        throw side.version === "earlier" ? notComparable(error) : error;
      });
      report(`The companies of ${side.version} are there`);
    }
    const all: MeasuredKind[] = [];
    for (let round = 0; round < rounds; round += 1) {
      // In turns, so that neither always comes first.
      for (const side of round % 2 === 0 ? sides : sides.toReversed()) {
        const measured = await side.measure();
        all.push(...measured);
        report(
          `${side.version}: ${measured.map((one) => `${one.kind} ${Math.round(one.processorTime)} µs`).join(", ")}`,
        );
      }
    }
    return isFastEnough(all, limit);
  } finally {
    await close();
  }
}

/** GitHub also gives out the commits of a fork by their ID, and nobody has reviewed those. */
function refuseUnlessOnMain(commit: string): void {
  try {
    execFileSync("git", ["-C", repository, "merge-base", "--is-ancestor", commit, "origin/main"], { stdio: "pipe" });
  } catch {
    throw new Error(`${commit} is not on main, so it is not run. Name one of main in tests/trials/earlier/commit.ts.`);
  }
}

const notComparable = (cause: unknown) =>
  new Error(
    `This cannot be compared, which does not mean that it got slower: the app of today does not run on ${earlier.commit}. ` +
      "Move the commit forward in tests/trials/earlier/commit.ts, and say why.",
    { cause },
  );

function build(code: string): void {
  execFileSync("git", ["-C", repository, "worktree", "add", "--detach", code, earlier.commit], { stdio: "pipe" });
  const inCode = { cwd: code, stdio: "pipe" } as const;
  execFileSync("npx", ["--yes", "pnpm@12.29.0", "install", "--frozen-lockfile"], inCode);
  execFileSync(process.execPath, ["--run", "build"], inCode);
}

/** One version with a database of its own, because each brings its own tables. */
class MeasuredVersion {
  readonly version: Version;
  readonly #root: string;
  readonly #app: string;
  readonly #containers: TrialContainers;
  readonly #processors = processorsInHalves();
  #starts = 0;
  #prepared:
    | {
        readonly database: TrialDatabase;
        readonly container: Container;
        readonly environment: Readonly<Record<string, string>>;
        readonly token: string;
      }
    | undefined;

  constructor(version: Version, root: string, app: string) {
    this.version = version;
    this.#root = root;
    this.#app = app;
    this.#containers = new TrialContainers(`${version}-${randomBytes(4).toString("hex")}`);
  }

  async prepare(): Promise<void> {
    const containers = this.#containers;
    await containers.open();
    copyTentApp(this.#app);
    const place = { ...placeOf(this.#processors.database), memory: "4g" };
    const { database, container } = await startDatabase(containers, "postgres", this.#app, place);
    const environment = environmentOfTentApp(database);
    const { clerk } = await prepareTentApp({
      ...{ containers, database, app: this.#app, environment, password: `${secret()} for this trial` },
      root: this.#root,
    });
    await keepAsBefore(database, databasesOfTentApp);
    this.#prepared = { database, container, environment, token: clerk };
  }

  /** One start with the database as it was before, and each kind of request once. */
  async measure(): Promise<readonly MeasuredKind[]> {
    if (this.#prepared === undefined) {
      throw new TypeError("Prepare it first.");
    }
    const { database, container, environment, token } = this.#prepared;
    const [containers, { app: ofApp, callers: ofCallers }] = [this.#containers, this.#processors];
    await copyFromBefore(database, databasesOfTentApp, "migrations");
    this.#starts += 1;
    const app = await startServer(containers, this.version, {
      ...{ name: `app-${this.#starts}`, memory: "2g", ...placeOf(ofApp) },
      ...serverOfTentApp(this.#app, environment, connections, this.#root),
    });
    const name = `callers-${this.#starts}`;
    const load = await startLoad({ containers, name, place: placeOf(ofCallers), app, token, people });
    const measured: MeasuredKind[] = [];
    for (const kind of kinds) {
      const what = `${this.version}, ${kind}`;
      const { processorTime } = await measureKind(containers, load, { kind, seconds, watched: [app, container], what });
      measured.push({ version: this.version, kind, processorTime });
    }
    await containers.kill(load.callers);
    await containers.kill(app);
    return measured;
  }

  close(): Promise<void> {
    return this.#containers.close();
  }
}

/** Prints the middle of all rounds, and how far a round is from it at most. */
function isFastEnough(all: readonly MeasuredKind[], limit = Number.POSITIVE_INFINITY): boolean {
  console.log(`\nProcessor time of the app for one answer. ${cpus()[0]?.model}, Node.js ${process.versions.node}`);
  const rows = kinds.map((kind) => {
    const of = (version: Version) => {
      const own = all.filter((one) => one.kind === kind && one.version === version).map((one) => one.processorTime);
      const half = middle(own);
      return { half, off: Math.max(...own.map((one) => Math.abs(one / half - 1))) * 100 };
    };
    const [today, before] = [of("today"), of("earlier")];
    return { kind, today, before, more: (today.half / before.half - 1) * 100 };
  });
  console.table(
    rows.map(({ kind, today, before, more }) => ({
      kind,
      "earlier, µs": Math.round(before.half),
      "today, µs": Math.round(today.half),
      "more, of 100": Number(more.toFixed(1)),
      "a round is off by, of 100": Number(Math.max(today.off, before.off).toFixed(1)),
    })),
  );
  const slower = rows.filter(({ more }) => more > limit);
  for (const { kind, more } of slower) {
    console.log(
      `SLOWER: a ${kind} needs ${more.toFixed(1)} of 100 more than at ${earlier.commit}, and ${limit} are allowed. ` +
        `Look for the reason in the commits since then: git log ${earlier.commit}..origin/main`,
    );
  }
  return slower.length === 0;
}
