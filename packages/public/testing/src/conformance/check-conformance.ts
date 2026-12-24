// Runs the tests of an app on each kind of database (RFC 33 rules 26, 27, 34 and 35).
import { join, resolve } from "node:path";
import {
  DatabaseError,
  type DatabaseOptions,
  isEmptyDatabase,
  removeTestDatabasesOf,
  testServerOf,
} from "@unpublished/database";
import { allSetups } from "../app/app.ts";
import { type Difference, makeTestReport, type RunFacts, type TestReport } from "../run-report/run-report.ts";
import type { Limits } from "./run-file.ts";
import { type AuthorTests, type Place, runAuthorTests } from "./run-files.ts";
import { secretsOf } from "./secrets.ts";

type Tested = RunFacts["setups"][number];
interface Looked {
  readonly setup: Tested;
  readonly place?: Place;
  readonly isUsed?: true;
}

const usualLimits: Limits = { fileMs: 60_000, callMs: 10_000, runs: 10 };

/** It only reads. A server that cannot be used is told with the code of its error. */
async function lookAt(options: DatabaseOptions, environment: NodeJS.ProcessEnv): Promise<Looked> {
  try {
    const { name, version } = await testServerOf(options);
    if (!(await isEmptyDatabase(options))) {
      return { setup: { name, version, tried: false, why: "its database is not empty", counts: true }, isUsed: true };
    }
    const clean = (mark: string) => removeTestDatabasesOf(options, mark);
    return { setup: { name, version, tried: true, counts: true }, place: { name, version, environment, clean } };
  } catch (error) {
    if (!(error instanceof DatabaseError)) {
      throw error;
    }
    const why = `${error.code}: ${error.message}`;
    return { setup: { name: options.engine, tried: false, why, counts: true } };
  }
}

/** Those that nobody named. That there is no cluster is only said. */
export const missing = (setups: readonly Tested[]): readonly Tested[] =>
  ["postgres", "mariadb", "galera"]
    .filter((name) => !setups.some((setup) => setup.name === name))
    .map((name) =>
      name === "galera" ? { name, tried: false, counts: false } : { name, tried: false, why: "no setup", counts: true },
    );

const notEmpty: Difference = {
  code: "conformance.not_empty",
  says: "The database that a setup names is not empty, so nothing was run.",
  where: ["APP_TEST_SETUPS_FILE"],
  fix: "name an empty database. Tests make their own beside it.",
};
const noSetup: Difference = {
  code: "test.no_setup",
  says: "There is no database server for tests.",
  where: ["APP_TEST_SETUPS_FILE"],
  fix: "write a file that lists one, and name it in this variable.",
};
const nothing: AuthorTests = { found: [], untested: [], requests: 0, left: new Map() };
/** Exported for our own test: a server only rarely refuses to remove one. */
export const whatIsLeft = (starts: readonly string[]) =>
  `a process was stopped, and its database may be left. Its name begins with ${starts.join(" or ")}`;

/** With other limits only in our own tests. */
export async function checkWithin(app: string, tests: string, limits: Limits): Promise<TestReport> {
  const options = allSetups(process.env);
  const looked = await Promise.all(
    options.map((one, index) => lookAt(one, { ...process.env, APP_TEST_SETUP: String(index + 1) })),
  );
  const isUsed = looked.some((one) => one.isUsed);
  const places = isUsed ? [] : looked.flatMap(({ place }) => (place === undefined ? [] : [place]));
  const { found, untested, requests, left } =
    places.length === 0 ? nothing : await runAuthorTests(tests, places, limits);
  const setups = looked.map(({ setup, place }) => {
    const starts = place && left.get(place);
    return { ...setup, ...(isUsed && { tried: false }), ...(starts && { why: whatIsLeft(starts) }) };
  });
  return makeTestReport({
    test: "conformance",
    tried: { collections: 0, relations: 0, actions: 0, requests },
    untested,
    setups: [...setups, ...missing(setups)],
    found: [...found, ...(isUsed ? [notEmpty] : []), ...(options.length === 0 ? [noSetup] : [])],
    secrets: [...options.flatMap(({ password }) => password?.reveal() ?? []), ...secretsOf(app, process.env)],
  });
}

/**
 * Runs each file in `tests` that ends in `.test.ts` or `.test.js`, on each server that `APP_TEST_SETUPS_FILE` lists.
 * `tests` is the folder `tests/` of the app, unless you name another one.
 */
export function checkConformance(folder: string, options: { readonly tests?: string } = {}): Promise<TestReport> {
  const app = resolve(folder);
  return checkWithin(app, resolve(options.tests ?? join(app, "tests")), usualLimits);
}
