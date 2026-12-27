// Opens an app for a test (RFC 33 rules 3, 5 and 7 to 13).
import { AsyncResource } from "node:async_hooks";
import { randomBytes, webcrypto } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after } from "node:test";
import {
  type Duration,
  type Fake,
  isSingleton,
  type ServiceDefinition,
  type ServiceFake,
  type SingletonDefinition,
  type SingletonFake,
  safeValue,
  secondsOf,
} from "@unpublished/contracts";
import { roleStore } from "@unpublished/data";
import {
  type DatabaseOptions,
  expand,
  finishMigration,
  isEmptyDatabase,
  makeTestDatabase,
  planMigration,
  removeOldTestDatabases,
} from "@unpublished/database";
import { inWords, warningInWords } from "@unpublished/kernel";
import {
  type AppEntry,
  type AppReport,
  openApp,
  type PreparedApp,
  prepareApp,
  readModel,
  saidInWords,
  type UnfinishedJob,
} from "@unpublished/runtime";
import { closeNetwork } from "../guard/guard.ts";
import { type TestWorkspace, workspaceIn } from "./client.ts";
import { type TestClock, testClock } from "./clock.ts";
import { testIds } from "./ids.ts";
import { seenIn } from "./seen.ts";
import { chosenSetup, withOwnSetups } from "./setups.ts";

export interface TestApp {
  /** It gives every time that the framework saves, and a part of each ID. So two runs give the same ones. */
  readonly clock: TestClock;
  /** A new one. Each test takes its own. */
  workspace(): Promise<TestWorkspace>;
  /**
   * Runs every job that is due, in all workspaces, one after another. In a test none runs by itself. `after`, such as "2 hours",
   * moves the clock first. Gives those that were tried and did not come to their end, so nothing went wrong if the list is
   * empty.
   */
  settle(options?: { readonly after?: Duration }): Promise<readonly UnfinishedJob[]>;
  /**
   * What the code of the app has written to its log, in order and as production has it. So a value that is missing here is
   * missing there too.
   */
  readonly logged: readonly AppEntry[];
  /** Removes the database. It also happens when the tests of the file are over. */
  close(): Promise<void>;
}

export interface TestAppOptions {
  /** They count in this app alone. */
  readonly fakes?: readonly Fake[];
}

/** Only what a test uses of it, also of an instance of a class. */
type Stub<Real> =
  Real extends Promise<infer Made>
    ? Promise<Stub<Made>>
    : Real extends (...given: never) => unknown
      ? Real
      : Real extends object
        ? { readonly [Name in keyof Real]?: Stub<Real[Name]> }
        : Real;

/** Puts these methods in the place of a service, wherever the app uses it. Any other method of it is refused. */
export function fake<Methods extends object>(
  service: ServiceDefinition<Methods>,
  methods: Partial<Methods>,
): ServiceFake;
/**
 * `use` gives this in the place of a singleton: a promise if its `create` is `async`. The real one is never made, and nobody
 * asks for its secrets.
 */
export function fake<Given extends object>(
  singleton: SingletonDefinition<Given>,
  given: Stub<NoInfer<Given>>,
): SingletonFake;
export function fake(real: ServiceDefinition | SingletonDefinition, standIn: object): Fake {
  return isSingleton(real) ? { singleton: real, given: standIn } : { service: real, methods: standIn };
}

type Problems = Parameters<typeof inWords>[0][];

function refusal(problems: Readonly<Problems>, warnings: Readonly<Problems> = []): Error {
  const text = [...problems.map(inWords), ...warnings.map(warningInWords)].join("");
  return Object.assign(new Error(text), { code: problems[0]?.code, problems });
}

const looked = new Map<string, Promise<void>>();

/** Once for each setup in a process. */
function lookAt(setup: DatabaseOptions): Promise<void> {
  const { engine, host, port, name } = setup;
  const key = JSON.stringify([engine, host, port, name]);
  const look = async () => {
    if (!(await isEmptyDatabase(setup))) {
      const message =
        "The database that the setup names is not empty. Name an empty one: tests make their own beside it.";
      throw Object.assign(new Error(message), { code: "conformance.not_empty" });
    }
    await removeOldTestDatabases(setup);
  };
  const running = looked.get(key) ?? look();
  looked.set(key, running);
  return running;
}

/**
 * What stands over the settings of the app. `openApp` gets the real address, so this one is made up: no error can show
 * it, and no secret of the app has to be there.
 */
const settingsFor = (engine: DatabaseOptions["engine"]) => ({
  ...{ APP__CORE__ENVIRONMENT: "development", APP__CORE__HOST: "127.0.0.1", APP__CORE__APP_KEY: "env:APP_TEST_UNUSED" },
  ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_PORT: "1" },
  ...{ APP__CORE__DATABASE_NAME: "unused", APP__CORE__DATABASE_USER: "unused", APP__CORE__DATABASE_TLS: "false" },
  ...{ APP__CORE__DATABASE_PASSWORD: "env:APP_TEST_UNUSED", APP__CORE__DATABASE_CA: "env:APP_TEST_UNUSED" },
  ...{ APP__CORE__DATABASE_MIGRATION_USER: "unused", APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:APP_TEST_UNUSED" },
  // Each workspace of a test is asked as the only one of an app, whatever the settings of this one say.
  ...{ APP__CORE__WORKSPACES: "one", APP__CORE__CONTROL_DATABASE_NAME: "unused_control" },
  APP_TEST_UNUSED: "unused",
});

/** Writes the one migration that makes the tables of this app. For a model with a mistake `prepareApp` says so. */
async function writeMigration(app: string, folder: string): Promise<void> {
  const read = await readModel(app);
  if (!read.ok) {
    return;
  }
  const planned = await planMigration(folder, read.value.model, read.value.packages);
  if (!planned.ok) {
    throw refusal(planned.problems);
  }
  if (planned.migration !== undefined) {
    const finished = await finishMigration(folder, { slug: "test" });
    if (!finished.ok) {
      throw refusal(finished.problems);
    }
  }
}

async function prepare(
  folder: string,
  engine: DatabaseOptions["engine"],
  fakes: readonly Fake[],
): Promise<PreparedApp> {
  const own = existsSync(join(folder, "migrations"));
  const migrationsIn = own ? undefined : await mkdtemp(join(tmpdir(), "test-app-"));
  try {
    if (migrationsIn !== undefined) {
      await writeMigration(folder, migrationsIn);
    }
    const environment = { ...process.env, ...settingsFor(engine) };
    const options = {
      testRole: true,
      fakes,
      routeSecret: secretMaker(),
      ...(migrationsIn && { migrationsIn }),
    } as const;
    const prepared = await prepareApp(folder, environment, options);
    if (!prepared.ok) {
      throw refusal(prepared.problems, prepared.warnings);
    }
    return prepared.value;
  } finally {
    if (migrationsIn !== undefined) {
      await rm(migrationsIn, { recursive: true, force: true });
    }
  }
}

/** Of this form, a secret fits every scheme. The same reference gives the same one, as in a running app. */
function secretMaker(): (reference: string) => string {
  const made = new Map<string, string>();
  return (reference) => {
    const secret = made.get(reference) ?? `whsec_${randomBytes(32).toString("base64")}`;
    made.set(reference, secret);
    return secret;
  };
}

/** Where to look, and what the error says or the framework knows of it, as in the window of `dev`. */
function report({ action, error, known }: AppReport): void {
  const { code = "an error", at } = error;
  const where = typeof at === "string" ? at : at.join(", ");
  const why = known === undefined ? "" : `. It ${known.what}. To repair it: ${known.fix}`;
  process.stderr.write(`${action} failed: ${code} at ${where}${why}\n${known === undefined ? saidInWords(error) : ""}`);
}

/** Stands before each mark of a page that an app under test gives, so that such a mark can be told from any other text. */
export const startOfMarks = "test-page-mark";

/** For the marks of pages, as `runApp` makes one from the key of the app. It is good for this app alone. */
async function markKey() {
  const key = await webcrypto.subtle.importKey("raw", randomBytes(32), "HKDF", false, ["deriveBits", "deriveKey"]);
  return { mark: startOfMarks, key };
}

/** What the leak test needs beside what a test of an author gets. */
export interface World extends TestApp {
  readonly prepared: PreparedApp;
  readonly database: DatabaseOptions;
  /** The workspace with this number, which is a part of its ID and of each ID in it. */
  numbered(number: number): TestWorkspace;
}

/** As long as a request of a test may take. */
const longestJobMs = 10_000;

function milliseconds(time: Duration): number {
  const seconds = secondsOf(time);
  if (seconds === undefined) {
    throw new TypeError(`settle cannot move the clock by ${safeValue(time)}. Expected: a time such as "2 hours".`);
  }
  return seconds * 1_000;
}

async function openIn(app: PreparedApp, setup: DatabaseOptions, fakes: readonly Fake[]): Promise<World> {
  const made = await makeTestDatabase(setup, [], process.env["APP_TEST_RUN"]);
  try {
    const database = { ...setup, name: made.name };
    const run = await expand({ database, history: app.history });
    if (!run.ok) {
      throw refusal(run.problems);
    }
    const clock = testClock();
    const ids = testIds(clock);
    const logged: AppEntry[] = [];
    const open = await openApp(app, {
      logged: (entry) => logged.push(entry),
      ...{ database, principalsOf: roleStore.principalsOf, report, fakes },
      ...{ now: () => new Date(clock.now), newIds: ids.newIds, markKeys: [await markKey()] },
      membersJustSignedIn: true,
    });
    const origin = new URL(app.app.core.get<string | undefined>("publicUrl") ?? "http://localhost").origin;
    const seen = seenIn(app, database);
    const reached = { ...open, origin, seen };
    let closed: Promise<void> | undefined;
    return {
      ...{ clock, prepared: app, database, logged },
      async workspace() {
        if (closed !== undefined) {
          throw new Error("This app is closed. Open it again with testApp.");
        }
        const id = ids.workspace(); // Until `create` of `control-plane` is there (rule 13).
        await open.addWorkspace(id);
        return workspaceIn(id, reached);
      },
      numbered: (number) => workspaceIn(ids.workspace(number), reached),
      async settle({ after: time } = {}) {
        if (time !== undefined) {
          clock.set(new Date(Date.parse(clock.now) + milliseconds(time)).toISOString());
        }
        return open.settle(longestJobMs);
      },
      close() {
        closed ??= seen
          .keep()
          .finally(() => open.close())
          .finally(made.remove);
        return closed;
      },
    };
  } catch (error) {
    await made.remove();
    throw error;
  }
}

/** For a process that the kit started. Whoever calls this closes it. */
export async function openWorld(folder: string, { fakes = [] }: TestAppOptions = {}): Promise<World> {
  const place = resolve(folder); // Once: the current folder may change between the steps.
  const setup = chosenSetup(withOwnSetups(place, process.env));
  closeNetwork(setup); // Before any code of the app is loaded.
  await lookAt(setup);
  return openIn(await prepare(place, setup.engine, fakes), setup, fakes);
}

const opened: TestApp[] = [];
/** Of the whole file. Called in a hook or a test, `after` would close the app at the end of that one. */
const afterAll = AsyncResource.bind(after);

/**
 * Opens the app of this folder in a new database, on the server that `APP_TEST_SETUPS_FILE` names, or `.env.tests.json` in
 * the folder. From then on, the whole process reaches nothing but this server: a try gives `test.outside_call`. Other
 * programs and workers stay possible.
 */
export async function testApp(folder: string, options: TestAppOptions = {}): Promise<TestApp> {
  const { clock, workspace, settle, logged, close } = await openWorld(folder, options);
  const app: TestApp = { clock, workspace, settle, logged, close };
  if (opened.push(app) === 1) {
    afterAll(async () => {
      await Promise.all(opened.map((one) => one.close()));
    });
  }
  return app;
}
