// The tests of an author on each setup, and what failed where (RFC 33 rules 27 and 34).
import { globSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { OutsideCall } from "../guard/guard.ts";
import type { Difference, TestReport } from "../run-report/run-report.ts";
import { type Compared, compareFile, type NotCompared, notComparedIn, type WrittenTests } from "./compare.ts";
import { comparedVariable } from "./record.ts";
import { type FileRun, type Limits, type Lost, nameOf, runFile, type Setup } from "./run-file.ts";

/** A setup that is tried. */
export interface Place extends Setup {
  readonly name: string;
  readonly version: string;
}
export interface AuthorTests {
  readonly found: readonly Difference[];
  readonly untested: TestReport["untested"];
  readonly testsNotCompared: NotCompared;
  /** The most that one setup had. */
  readonly requests: number;
  /** How the names begin of databases that may be left there. */
  readonly left: ReadonlyMap<Place, readonly string[]>;
}

const thing = "The author's tests";
const byText = (a: string, b: string) => Number(a > b) - Number(a < b);

/** What is the same on several setups is told once, with their names. */
interface Fact {
  readonly file: string;
  /** Absent: it is about the whole file. */
  readonly test?: string;
  readonly says: string;
  readonly code: "conformance.test_failed" | "conformance.no_answer" | "test.outside_call" | "untested";
  readonly where?: string;
  readonly error?: string;
}

const seconds = (ms: number) => `${ms / 1000} second${ms === 1000 ? "" : "s"}`;

function lostFact({ test, why, error }: Lost, { fileMs, callMs }: Limits): Omit<Fact, "file"> {
  const which = test === undefined ? "the tests of the file were" : "the test was";
  const one = { ...(test !== undefined && { test }) };
  switch (why) {
    case "call":
      return { ...one, code: "conformance.no_answer", says: `A call had no answer after ${seconds(callMs)}` };
    case "time":
      return { ...one, code: "conformance.no_answer", says: `After ${seconds(fileMs)}, ${which} not over` };
    case "exit":
      return { ...one, code: "conformance.no_answer", says: `The process ended before ${which} over` };
    case "broken":
      return { ...one, code: "conformance.test_failed", says: "The file cannot be run", ...(error && { error }) };
  }
}

export const outsideSays: Readonly<Record<OutsideCall["what"], string>> = {
  connection: "The code tried to open a connection",
  datagram: "The code tried to send a datagram",
  name: "The code tried to look up a name",
  program: "The code tried to start another program",
  worker: "The code tried to start a worker",
};

/** The first line of the stack that is not one of Node.js, without the folder of the tests. */
export function placeOf({ place }: OutsideCall, folder: string): string {
  const line = place.split("\n").find((one) => one.trim() !== "" && !one.includes("node:")) ?? "";
  const at = /(?:file:\/\/)?(\/[^()]*):\d+\)?$/.exec(line.trim())?.[1];
  return at === undefined ? "a place that is not known" : relative(folder, at);
}

function factsOf(file: string, { tests, lost, outside }: FileRun, folder: string, limits: Limits): readonly Fact[] {
  return [
    ...tests.flatMap(({ test, state, error }): Fact[] => {
      if (state === "passed") {
        return [];
      }
      if (test === "") {
        return [
          { file, code: "conformance.test_failed", says: "The file fails after its tests", ...(error && { error }) },
        ];
      }
      return state === "failed"
        ? [
            {
              file,
              test,
              code: "conformance.test_failed",
              says: "The test fails",
              ...(error !== undefined && { error }),
            },
          ]
        : [{ file, test, code: "untested", says: state === "skipped" ? "it is skipped" : 'it is marked as "todo"' }];
    }),
    ...lost.map((one) => ({ file, ...lostFact(one, limits) })),
    ...outside.map(
      (one): Fact => ({ file, code: "test.outside_call", says: outsideSays[one.what], where: placeOf(one, folder) }),
    ),
  ];
}

const fixes = {
  "conformance.test_failed": "correct the plugin or the test.",
  "conformance.no_answer": "find out what the test waits for, or what ends the process.",
  "test.outside_call": "put a plugin in its place that gives the answer without a network.",
};
type On = { readonly place: Place; readonly fact: Fact };

const namesOf = (all: readonly On[]) =>
  [...new Set(all.map(({ place }) => `${place.name} ${place.version}`))].sort(byText).join(" and ");

function problemOf(code: keyof typeof fixes, all: readonly [On, ...On[]]): Difference {
  const { file, test, says, where = file } = all[0].fact;
  const answers = all.flatMap(({ place: { name, version }, fact: { error } }) =>
    error === undefined || error === "" ? [] : [{ name, version, answer: error }],
  );
  return {
    ...{ code, file, thing, says: `${says} on ${namesOf(all)}.`, where: [where], fix: fixes[code] },
    ...(test !== undefined && { test }),
    ...(answers.length > 0 && { answers }),
  };
}

/** By what they say. A name that two tests of a file have is told for each of them. */
function together(facts: ReadonlyMap<Place, readonly Fact[]>): readonly (readonly [On, ...On[]])[] {
  const groups = new Map<string, [On, ...On[]]>();
  for (const [place, all] of facts) {
    const seen = new Map<string, number>();
    for (const fact of all) {
      const { file, test, code, says, where } = fact;
      const same = JSON.stringify([file, test, code, says, where]);
      const number = (seen.get(same) ?? 0) + 1;
      seen.set(same, number);
      if (code === "test.outside_call" && number > 1) {
        continue; // Often a loop. The place is what counts.
      }
      const key = `${same} ${number}`;
      const group = groups.get(key);
      if (group === undefined) {
        groups.set(key, [{ place, fact }]);
      } else {
        group.push({ place, fact });
      }
    }
  }
  return [...groups.values()];
}

/** Node.js says nothing of the tests that such a mark leaves out, so the text of the file has to show it. */
const markOnly = /\.only\s*\(|\bonly\s*:\s*true\b|\bonly\b[^;]*\bfrom\s*["']node:test["']/;

/** A test that failed stopped somewhere, so what it stored says nothing. */
function writtenIn({ tests, written }: FileRun): WrittenTests {
  const failed = new Set(tests.filter(({ state }) => state === "failed").map(({ test }) => test));
  return new Map(
    [...written].map(([id, one]) => [
      id,
      failed.has(nameOf(id)) && one.lacks === undefined ? { ...one, stored: [], lacks: "failed" } : one,
    ]),
  );
}

/** Setups at the same time, and in each one process after another (rule 26). */
export async function runAuthorTests(folder: string, places: readonly Place[], limits: Limits): Promise<AuthorTests> {
  const files = globSync("**/*.test.{ts,js}", { cwd: folder, exclude: (name) => name === "node_modules" }).sort(byText);
  const owner = "app";
  const left = new Map<Place, readonly string[]>();
  const nothing = (why: string) => ({
    found: [],
    untested: [{ owner, name: "the author's tests", why }],
    testsNotCompared: [],
    requests: 0,
    left,
  });
  if (files.length === 0) {
    return nothing("there is no file that ends in .test.ts or .test.js");
  }
  const calls: number[] = [];
  // In the order of the setups, and not of their end, so that two runs give the same report.
  const written = new Map(
    files.map((file) => [file, new Map(places.map((place): [Place, WrittenTests] => [place, new Map()]))]),
  );
  const runOn = async (file: string, place: Place) => {
    // With one database there is nothing to compare.
    const environment = { ...place.environment, ...(places.length > 1 && { [comparedVariable]: "1" }) };
    const run = await runFile(join(folder, file), { ...place, environment }, limits);
    if (run.left.length > 0) {
      left.set(place, [...(left.get(place) ?? []), ...run.left]);
    }
    return run;
  };
  const ran = await Promise.all(
    places.map(async (place) => {
      const facts: Fact[] = [];
      let count = 0;
      for (const file of files) {
        if (markOnly.test(readFileSync(join(folder, file), "utf8"))) {
          facts.push({ file, code: "untested", says: 'one is marked as "only", so others do not run' });
        }
        const run = await runOn(file, place);
        written.get(file)?.set(place, writtenIn(run));
        facts.push(...factsOf(file, run, folder, limits));
        count += run.calls;
      }
      calls.push(count);
      return [place, facts] as const;
    }),
  );
  const compared: Compared[] = [];
  for (const [file, on] of written) {
    compared.push(await compareFile(file, on, async (place) => writtenIn(await runOn(file, place))));
  }
  const groups = together(new Map(ran));
  const found = [
    ...groups.flatMap((all) => (all[0].fact.code === "untested" ? [] : [problemOf(all[0].fact.code, all)])),
    ...compared.flatMap((one) => one.found),
  ];
  const notRun = groups.flatMap((all) => {
    const { code, file, test, says } = all[0].fact;
    return code === "untested"
      ? [{ owner, name: `${file}: ${test ?? "its tests"}`, why: `${says} on ${namesOf(all)}` }]
      : [];
  });
  const untested = [...notRun, ...compared.flatMap((one) => one.untested)];
  const testsNotCompared = notComparedIn([...written.values()]);
  const requests = Math.max(...calls);
  const isSilent = requests === 0 && found.length === 0 && untested.length === 0;
  return isSilent
    ? nothing("none of them asks the app for anything")
    : { found, untested, testsNotCompared, requests, left };
}
