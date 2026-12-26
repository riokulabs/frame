// Runs the tests of an app on each kind of database (RFC 33 rules 26, 27, 34 and 35).
import { join, resolve } from "node:path";
import { allSetups, withOwnSetups } from "../app/app.ts";
import { makeTestReport, type TestReport } from "../run-report/run-report.ts";
import { lookAt, noSetup, notEmpty, type Tested } from "./look.ts";
import { tryRareValues } from "./rare.ts";
import type { Limits } from "./run-file.ts";
import { type AuthorTests, runAuthorTests } from "./run-files.ts";
import { secretsOf } from "./secrets.ts";

/** For the rare values of one field. */
const usualRareMs = 60_000;
const usualLimits: Limits = { fileMs: 60_000, callMs: 10_000, runs: 10 };

/** Those that nobody named. That there is no cluster is only said. */
export const missing = (setups: readonly Tested[]): readonly Tested[] =>
  ["postgres", "mariadb", "galera"]
    .filter((name) => !setups.some((setup) => setup.name === name))
    .map((name) =>
      name === "galera" ? { name, tried: false, counts: false } : { name, tried: false, why: "no setup", counts: true },
    );

const nothing: AuthorTests = { found: [], untested: [], testsNotCompared: [], requests: 0, left: new Map() };
/** Exported for our own test: a server only rarely refuses to remove one. */
export const whatIsLeft = (starts: readonly string[]) =>
  `a process was stopped, and its database may be left. Its name begins with ${starts.join(" or ")}`;

/** With other limits only in our own tests. */
export async function checkWithin(
  app: string,
  tests: string,
  limits: Limits,
  rareMs = usualRareMs,
): Promise<TestReport> {
  const environment = withOwnSetups(app, process.env);
  const options = allSetups(environment);
  const looked = await Promise.all(
    options.map((one, index) => lookAt(one, { ...environment, APP_TEST_SETUP: String(index + 1) })),
  );
  const isUsed = looked.some((one) => one.isUsed);
  const places = isUsed ? [] : looked.flatMap(({ place }) => (place === undefined ? [] : [place]));
  const { found, untested, testsNotCompared, requests, left } =
    places.length === 0 ? nothing : await runAuthorTests(tests, places, limits);
  // One process after another on each setup.
  const rare = await tryRareValues(app, places, rareMs);
  const setups = looked.map(({ setup, place }) => {
    const starts = place && [...(left.get(place) ?? []), ...(rare.left.get(place) ?? [])];
    return {
      ...setup,
      ...(isUsed && { tried: false }),
      ...(starts && starts.length > 0 && { why: whatIsLeft(starts) }),
    };
  });
  return makeTestReport({
    test: "conformance",
    tried: { collections: rare.collections, relations: 0, actions: 0, requests },
    ...{ untested: [...untested, ...rare.untested], testsNotCompared },
    setups: [...setups, ...missing(setups)],
    found: [...found, ...rare.found, ...(isUsed ? [notEmpty] : []), ...(options.length === 0 ? [noSetup] : [])],
    secrets: [...options.flatMap(({ password }) => password?.reveal() ?? []), ...secretsOf(app, process.env)],
  });
}

/**
 * Runs each file in `tests` that ends in `.test.ts` or `.test.js`, on each server of the list: that in
 * `APP_TEST_SETUPS_FILE`, or `.env.tests.json` of the app.
 * `tests` is the folder `tests/` of the app, unless you name another one.
 */
export function checkConformance(folder: string, options: { readonly tests?: string } = {}): Promise<TestReport> {
  const app = resolve(folder);
  return checkWithin(app, resolve(options.tests ?? join(app, "tests")), usualLimits);
}
