// Compares what the same test of an author sent and stored on each setup (RFC 33 rules 29 and 31).
import { isDeepStrictEqual } from "node:util";
import { isSteady, timesAgain } from "../again.ts";
import type { Difference, TestReport } from "../run-report/run-report.ts";
import { comparable, type Entry } from "./comparable.ts";
import type { Written } from "./record.ts";
import { nameOf } from "./run-file.ts";

interface Named {
  readonly name: string;
  readonly version: string;
}
/** By the test, as `begins` of `Told` has it. */
export type WrittenTests = ReadonlyMap<string, Written>;
export interface Compared {
  readonly found: readonly Difference[];
  readonly untested: TestReport["untested"];
}
type On<Place> = { readonly place: Place; readonly entries: readonly Entry[] };

const same = (all: readonly unknown[]) => all.every((one) => isDeepStrictEqual(one, all[0]));
const cameFor = (entries: readonly Entry[], key: string) => entries.filter((one) => one.key === key);
const upTo = (entries: readonly Entry[], key: string) =>
  entries.slice(0, entries.findIndex((one) => one.key === key) + 1);

/** Only where two of them have something. A test that ended early on one of them is told for itself. */
function firstDifference<Place>(all: readonly On<Place>[]): string | undefined {
  const keys = new Set(all.flatMap(({ entries }) => entries.map(({ key }) => key)));
  const ordered = [...keys].sort((a, b) => Number(!a.startsWith("call ")) - Number(!b.startsWith("call ")));
  return ordered.find((key) => !same(all.flatMap(({ entries }) => cameFor(entries, key).map(({ came }) => came))));
}

const placeText = (kind: string, name: string, owner: string | undefined) =>
  `${owner === undefined ? "" : `${owner}: `}${kind}["${name}"]`;

function aboutOf(entry: Entry): Pick<Difference, "says" | "where" | "owner" | "name" | "call"> & { sent?: unknown } {
  if ("asked" in entry) {
    const { kind, name, owner, sent } = entry.asked;
    const where = kind === "address" ? name : placeText(`${kind}s`, name, owner);
    const says = `${kind === "collection" ? `A question about ${name}` : name} gives different answers.`;
    return { ...{ says, where: [where], name, call: entry.call, sent }, ...(owner !== undefined && { owner }) };
  }
  const { table, collection } = entry.table;
  return collection === undefined
    ? { says: "The history that is stored differs.", where: [`table ${table}`], name: table }
    : {
        ...{ says: `What is stored of ${collection.name} differs.`, ...collection },
        where: [placeText("collections", collection.name, collection.owner)],
      };
}

/** Of a table, only the first row that differs. */
function shownIn(entry: Entry, all: readonly Entry[]): unknown {
  if ("asked" in entry) {
    return entry.came;
  }
  const rows = all.map(({ came }) => came as readonly unknown[]);
  const longest = Math.max(...rows.map(({ length }) => length));
  const at = Array.from({ length: longest }, (_, index) => index).find((index) => !same(rows.map((one) => one[index])));
  return (entry.came as readonly unknown[])[at ?? 0] ?? "no such row";
}

/** What one setup has for the entry that differs. */
export interface Having<Place> {
  readonly place: Place;
  readonly entry: Entry;
}
export const differentFix =
  "make the answer the same on each database, or name the databases that the plugin supports.";
export const answersOf = (all: readonly Having<Named>[]) =>
  all.map(({ place: { name, version }, entry }) => ({
    ...{
      name,
      version,
      answer: shownIn(
        entry,
        all.map((one) => one.entry),
      ),
    },
  }));

const problemIn =
  (file: string) =>
  (id: string, all: readonly Having<Named>[]): readonly Difference[] => {
    const [first] = all;
    return first === undefined
      ? []
      : [
          {
            ...{ code: "conformance.different", thing: "The author's tests", file, test: nameOf(id) },
            ...{ ...aboutOf(first.entry), answers: answersOf(all), fix: differentFix },
          },
        ];
  };

/** `again` runs the file once more, in new databases. */
export const compareFile = <Place extends Named>(
  file: string,
  ran: ReadonlyMap<Place, WrittenTests>,
  again: (place: Place) => Promise<WrittenTests>,
): Promise<Compared> =>
  compareRuns(ran, again, {
    problemOf: problemIn(file),
    untestedOf: (id) => ({ owner: "app", name: `${file}: ${nameOf(id)}` }),
  });

interface Told<Place> {
  readonly problemOf: (id: string, all: readonly Having<Place>[]) => readonly Difference[];
  readonly untestedOf: (id: string) => Omit<TestReport["untested"][number], "why">;
}

/** `again` makes the same once more, in new databases, at least for those that differ. What differs only by chance is no difference of the databases. */
export async function compareRuns<Place extends Named>(
  ran: ReadonlyMap<Place, WrittenTests>,
  again: (place: Place, differing: readonly string[]) => Promise<WrittenTests>,
  { problemOf, untestedOf }: Told<Place>,
): Promise<Compared> {
  const ids = new Set([...ran.values()].flatMap((tests) => [...tests.keys()]));
  const differing = [...ids].flatMap((id) => {
    const all = [...ran].flatMap(([place, tests]) => {
      const written = tests.get(id);
      return written === undefined ? [] : [{ place, entries: comparable(written) }];
    });
    const key = firstDifference(all);
    return key === undefined ? [] : [{ id, all, key }];
  });
  if (differing.length === 0) {
    return { found: [], untested: [] };
  }
  const more = new Map(
    await Promise.all(
      [...ran.keys()].map(async (place) => {
        const runs: WrittenTests[] = [];
        for (let run = 0; run < timesAgain; run += 1) {
          runs.push(
            await again(
              place,
              differing.map(({ id }) => id),
            ),
          );
        }
        return [place, runs] as const;
      }),
    ),
  );
  const found: Difference[] = [];
  const untested: TestReport["untested"][number][] = [];
  for (const { id, all, key } of differing) {
    const steady = all.every(({ place, entries }) => {
      const later = (more.get(place) ?? []).map((tests) => {
        const written = tests.get(id);
        return { one: written && upTo(comparable(written), key), other: undefined };
      });
      return isSteady([{ one: upTo(entries, key), other: undefined }, ...later]);
    });
    if (steady) {
      found.push(
        ...problemOf(
          id,
          all.flatMap(({ place, entries }) => cameFor(entries, key).map((entry) => ({ place, entry }))),
        ),
      );
    } else {
      untested.push({ ...untestedOf(id), why: "answers differently each time" });
    }
  }
  return { found, untested };
}

export type NotCompared = NonNullable<TestReport["testsNotCompared"]>;

/** Why one test was not compared as a whole. Nothing if it was. */
function missingIn(all: readonly (Written | undefined)[]): Omit<NotCompared[number], "tests"> | undefined {
  const having = all.filter((one) => one !== undefined);
  if (having.some(({ lacks }) => lacks === "mixed")) {
    return { why: "two calls ran at the same moment, in it or earlier in its workspace" };
  }
  if (having.length === 1) {
    return { why: "only one database has answers of it" };
  }
  if (having.some(({ lacks }) => lacks === "failed")) {
    return { inPart: true, why: "it failed, so what it stored does not count" };
  }
  return having.length < all.length ? { inPart: true, why: "not every database has answers of it" } : undefined;
}

/** For each file, what every setup wrote down. With one setup nothing is compared, and nobody expects it. */
export function notComparedIn(files: readonly ReadonlyMap<unknown, WrittenTests>[]): NotCompared {
  const counts = new Map<string, NotCompared[number]>();
  for (const setups of files.filter(({ size }) => size > 1)) {
    const all = [...setups.values()];
    for (const id of new Set(all.flatMap((tests) => [...tests.keys()]))) {
      const missing = missingIn(all.map((tests) => tests.get(id)));
      if (missing !== undefined) {
        counts.set(missing.why, { ...missing, tests: (counts.get(missing.why)?.tests ?? 0) + 1 });
      }
    }
  }
  return [...counts.values()].sort((a, b) => Number(a.why > b.why) - Number(a.why < b.why));
}
