// Saves values that databases treat differently, for each field of an app, and compares what each setup gives back (RFC 33
// rules 31, 32 and 50).
import { randomBytes } from "node:crypto";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { endOf, errorIn, type OutsideCall, startGuarded } from "../guard/guard.ts";
import type { Difference, OfApp, TestReport } from "../run-report/run-report.ts";
import type { Entry } from "./comparable.ts";
import { answersOf, compareRuns, differentFix, type Having, type WrittenTests } from "./compare.ts";
import { type RareJob, type RareTold, rareVariable, type TriedField } from "./rare-told.ts";
import type { Written } from "./record.ts";
import { outsideSays, type Place, placeOf } from "./run-files.ts";

const runsIn = fileURLToPath(new URL(`rare-run${extname(import.meta.url)}`, import.meta.url));

export interface RareTests {
  readonly found: readonly (Difference | OfApp)[];
  readonly untested: TestReport["untested"];
  /** How many were tried on each setup. */
  readonly collections: number;
  readonly left: ReadonlyMap<Place, readonly string[]>;
}
interface Lost {
  /** Absent: it ended before the first collection. */
  readonly collection?: string;
  readonly isLate: boolean;
  readonly error: string;
}
class Run {
  readonly written = new Map<string, Map<string, Written>>();
  readonly fields = new Map<string, TriedField>();
  readonly untested: TestReport["untested"][number][] = [];
  readonly over = new Set<string>();
  readonly lost: Lost[] = [];
  readonly outside: OutsideCall[] = [];
  readonly left: string[] = [];
  refused: Extract<RareTold, { readonly refused: unknown }>["refused"] = [];
  isOver = false;
  collection: string | undefined;

  hear(told: RareTold): void {
    if ("begins" in told) {
      this.collection = told.begins;
    } else if ("ends" in told) {
      this.over.add(told.ends);
      this.collection = undefined;
    } else if ("field" in told) {
      const { name, collection } = told.field;
      this.fields.set(name, told.field);
      this.written.set(collection, (this.written.get(collection) ?? new Map()).set(name, told.written));
    } else if ("untested" in told) {
      this.untested.push(told.untested);
    } else if ("refused" in told) {
      this.refused = told.refused;
    } else if ("over" in told) {
      this.isOver = true;
    }
  }
}

function toldIn(line: string): RareTold | undefined {
  try {
    const told: unknown = JSON.parse(line);
    if (typeof told !== "object" || told === null) {
      return undefined;
    }
    const { begins = "", ends = "", field = { name: "" }, written = {} } = told as Readonly<Record<string, unknown>>;
    const isWhole =
      [begins, ends, (field as { readonly name?: unknown } | null)?.name].every((one) => typeof one === "string") &&
      typeof written === "object" &&
      written !== null;
    return isWhole ? (told as RareTold) : undefined;
  } catch {
    return undefined; // The code under test can write there too.
  }
}

/** A collection that ends its process or takes too long is told, and the next process goes on behind it. */
async function runOn(place: Place, folder: string, limitMs: number, only?: readonly string[]): Promise<Run> {
  const run = new Run();
  const skip = new Set<string>();
  for (;;) {
    const mark = randomBytes(4).toString("hex");
    const job: RareJob = { folder, skip: [...skip], ...(only && { only }) };
    let isLate = false;
    let timer: NodeJS.Timeout | undefined;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        isLate = true;
        started.child.kill("SIGKILL");
      }, limitMs);
    };
    run.collection = undefined;
    const environment = { ...place.environment, APP_TEST_RUN: mark, [rareVariable]: JSON.stringify(job) };
    const started = startGuarded(runsIn, environment, {
      hear(line) {
        const told = toldIn(line);
        if (told !== undefined) {
          run.hear(told);
          if ("begins" in told) {
            wait();
          }
        }
      },
    });
    wait();
    const { outside, errors } = await endOf(started);
    clearTimeout(timer);
    run.outside.push(...outside);
    if (run.isOver || run.refused.length > 0) {
      return run;
    }
    await place.clean(mark).catch(() => run.left.push(`check_${mark}`));
    const { collection } = run;
    run.lost.push({ ...(collection !== undefined && { collection }), isLate, error: errorIn(errors) });
    if (collection === undefined) {
      return run; // Nobody knows what to leave out.
    }
    for (const one of [...run.over, collection]) {
      skip.add(one);
    }
  }
}

const isRefusal = ({ came }: Entry) => typeof came === "object" && came !== null && "code" in came;

/** The records of a page without what tells two of them with the same value apart. */
function onlyValues({ came }: Entry): unknown {
  const { records = [] } = came as { readonly records?: readonly Readonly<Record<string, unknown>>[] };
  return JSON.stringify(records.map(({ id: _, version: __, ...values }) => values));
}

/** What was compared, by the names that the documentation of a release has. */
export function comparedThing(entries: readonly Entry[], isUnique: boolean): string {
  const [first] = entries;
  if (first === undefined || !("asked" in first)) {
    return "What is stored";
  }
  const refused = entries.filter(isRefusal).length;
  if (refused > 0) {
    return isUnique && first.asked.kind === "action" && refused < entries.length ? "Unique values" : "Errors";
  }
  const { where, sort, limit } = first.asked.sent as Readonly<Record<string, unknown>>;
  if (first.asked.kind === "action" || (where !== undefined && limit === 1)) {
    return "Values";
  }
  if (sort === undefined) {
    return "Comparisons";
  }
  // Equal values in another order: nothing says which of them comes first.
  return new Set(entries.map(onlyValues)).size === 1 ? "Pages" : "Sorting";
}

const says: Readonly<Record<string, string>> = {
  Values: "gives back another value",
  Comparisons: "is found by another comparison",
  Sorting: "is sorted in another way",
  Pages: "has records with the same value in another order",
  "Unique values": "takes a value on one database that is there already on the other",
  Errors: "is refused in another way",
  "What is stored": "is stored in another way",
};

export function rareProblem(field: TriedField, all: readonly Having<Place>[]): readonly Difference[] {
  const [first] = all;
  if (first === undefined) {
    return [];
  }
  const { entry } = first;
  const { owner, name, collection } = field;
  const thing = comparedThing(
    all.map((one) => one.entry),
    field.isUnique,
  );
  return [
    {
      ...{ code: "conformance.different", thing, owner, name, says: `${name} ${says[thing]}.` },
      ...("asked" in entry && { sent: entry.asked.sent }),
      where: [`${owner}: collections["${collection}"].fields["${name.slice(collection.length + 1)}"]`],
      ...{ answers: answersOf(all), fix: differentFix },
    },
  ];
}

const nameOf = ({ name, version }: Place) => `${name} ${version}`;

function lostProblem(place: Place, { collection, isLate, error }: Lost, limitMs: number): Difference {
  const what = collection === undefined ? "the app was open" : `the rare values of ${collection} were over`;
  const when = isLate ? `After ${limitMs / 1000} seconds, not even ${what}` : `The process ended before ${what}`;
  return {
    ...{ code: "conformance.no_answer", thing: "The rare values", says: `${when} on ${nameOf(place)}.` },
    ...(collection !== undefined && { name: collection }),
    where: [collection === undefined ? "app.config.json" : `collections["${collection}"]`],
    ...(error !== "" && { answers: [{ name: place.name, version: place.version, answer: error }] }),
    fix: "find out what the app waits for when it saves or reads a record, or what ends the process.",
  };
}

/** Setups at the same time. With one there is nothing to compare. `limitMs` is for one collection. */
export async function tryRareValues(folder: string, places: readonly Place[], limitMs: number): Promise<RareTests> {
  const left = new Map<Place, readonly string[]>();
  if (places.length < 2) {
    return { found: [], untested: [], collections: 0, left };
  }
  const tried = async (place: Place, only?: readonly string[]) => {
    const run = await runOn(place, folder, limitMs, only);
    if (run.left.length > 0) {
      left.set(place, [...(left.get(place) ?? []), ...run.left]);
    }
    return run;
  };
  const runs = new Map(await Promise.all(places.map(async (place) => [place, await tried(place)] as const)));
  const all = [...runs.values()];
  const fields = new Map(all.flatMap((run) => [...run.fields]));
  const found: (Difference | OfApp)[] = [...runs].flatMap(([place, { lost }]) =>
    lost.map((one) => lostProblem(place, one, limitMs)),
  );
  // Each setup hears the same of an app that cannot be opened.
  found.push(...(all.find(({ refused }) => refused.length > 0)?.refused ?? []).map((problem) => ({ problem })));
  const outside = new Map(all.flatMap((run) => run.outside).map((call) => [placeOf(call, folder), call]));
  for (const [where, call] of outside) {
    const text = {
      says: `${outsideSays[call.what]}.`,
      fix: "put a plugin in its place that gives the answer without a network.",
    };
    found.push({ code: "test.outside_call", thing: "The rare values", ...text, where: [where] });
  }
  const untested = new Map(all.flatMap((run) => run.untested).map((one) => [`${one.name} ${one.why}`, one]));
  for (const collection of new Set(all.flatMap(({ written }) => [...written.keys()]))) {
    const written = new Map([...runs].map(([place, run]) => [place, run.written.get(collection) ?? new Map()]));
    const again = async (place: Place): Promise<WrittenTests> =>
      (await tried(place, [collection])).written.get(collection) ?? new Map();
    const compared = await compareRuns(written, again, {
      problemOf: (name, having) => {
        const field = fields.get(name);
        return field === undefined ? [] : rareProblem(field, having);
      },
      untestedOf: (name) => ({ owner: fields.get(name)?.owner ?? "app", name }),
    });
    found.push(...compared.found);
    for (const one of compared.untested) {
      untested.set(one.name, one);
    }
  }
  const collections = Math.min(...all.map(({ over }) => over.size));
  return { found, untested: [...untested.values()], collections, left };
}
