// Saves values that databases treat differently, for each field of an app, and compares what each setup gives back (RFC 33
// rules 31, 32 and 50).
import { randomBytes } from "node:crypto";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { endOf, errorIn, type OutsideCall, startGuarded } from "../guard/guard.ts";
import type { Difference, OfApp, TestReport } from "../run-report/run-report.ts";
import type { Entry } from "./comparable.ts";
import { answersOf, compareRuns, differentFix, type Having } from "./compare.ts";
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
  /** Absent: it was at no field. */
  readonly field?: TriedField;
  readonly isOpen: boolean;
  readonly isLate: boolean;
  readonly error: string;
}
class Run {
  readonly written = new Map<string, Written>();
  readonly fields = new Map<string, TriedField>();
  readonly untested: TestReport["untested"][number][] = [];
  /** The fields that are over. */
  readonly over = new Set<string>();
  readonly lost: Lost[] = [];
  readonly outside: OutsideCall[] = [];
  readonly left: string[] = [];
  refused: Extract<RareTold, { readonly refused: unknown }>["refused"] = [];
  isOver = false;
  #isOpen = false;
  #field: TriedField | undefined;
  /** Those that no later process tries. */
  readonly #skip = new Set<string>();

  /** What a new process gets. */
  next(): readonly string[] {
    this.#isOpen = false;
    this.#field = undefined;
    return [...this.#skip];
  }

  /** The process ended too early. Says whether another one can go on: if nothing is over, it would end in the same way. */
  lose(ended: Pick<Lost, "isLate" | "error">): boolean {
    const field = this.#field;
    const before = this.#skip.size;
    if (field !== undefined) {
      this.written.delete(field.name); // It had no end, so it is not compared.
    }
    for (const name of [...this.over, ...(field === undefined ? [] : [field.name])]) {
      this.#skip.add(name);
    }
    if (field !== undefined || this.lost.every((one) => one.field !== undefined)) {
      this.lost.push({ ...(field && { field }), isOpen: this.#isOpen, ...ended });
    }
    return this.#skip.size > before;
  }

  hear(told: RareTold): void {
    if ("begins" in told) {
      this.#field = told.begins;
      this.fields.set(told.begins.name, told.begins);
    } else if ("refused" in told) {
      this.refused = told.refused;
    } else if ("open" in told) {
      this.#isOpen = true;
    } else if ("over" in told) {
      this.isOver = true;
    } else if (this.#field !== undefined) {
      this.#ofField(this.#field, told);
    }
  }

  #ofField(
    { owner, name }: TriedField,
    told: Extract<RareTold, { written: unknown } | { untested: unknown } | { ends: unknown }>,
  ) {
    if ("written" in told) {
      this.written.set(name, told.written);
    } else if ("untested" in told) {
      this.untested.push({ owner, name, why: told.untested });
    } else {
      this.over.add(name);
      this.#field = undefined;
    }
  }
}

const isHolder = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/** The code under test can write there too, so a line can be anything. */
function toldIn(line: string): RareTold | undefined {
  try {
    const told: unknown = JSON.parse(line);
    if (!isHolder(told)) {
      return undefined;
    }
    const { begins = { name: "", collection: "" }, written = { calls: [], stored: [] }, refused = [] } = told;
    const isWhole =
      isHolder(begins) &&
      [begins["name"], begins["collection"]].every((one) => typeof one === "string") &&
      isHolder(written) &&
      [written["calls"], written["stored"], refused].every((one) => Array.isArray(one));
    return isWhole ? (told as unknown as RareTold) : undefined;
  } catch {
    return undefined;
  }
}

interface Trying {
  readonly folder: string;
  /** For one field, for opening the app, and for closing it. */
  readonly limitMs: number;
  /** The file that runs in the process. */
  readonly file: string;
}

/** One process, until it ends. `isLate`: it was ended. */
async function runOnce(run: Run, place: Place, { limitMs, file }: Trying, job: RareJob, mark: string) {
  let isLate = false;
  let timer: NodeJS.Timeout | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      isLate = true;
      started.child.kill("SIGKILL");
    }, limitMs);
  };
  const environment = { ...place.environment, APP_TEST_RUN: mark, [rareVariable]: JSON.stringify(job) };
  const started = startGuarded(file, environment, {
    hear(line) {
      const told = toldIn(line);
      if (told !== undefined) {
        run.hear(told);
        wait();
      }
    },
  });
  wait();
  const { outside, errors } = await endOf(started);
  clearTimeout(timer);
  run.outside.push(...outside);
  return { isLate, error: errorIn(errors) };
}

/** A field that ends its process or takes too long is told, and a new process goes on with the next one. */
async function runOn(place: Place, trying: Trying, only?: readonly string[]): Promise<Run> {
  const run = new Run();
  for (;;) {
    const mark = randomBytes(4).toString("hex");
    const job = { folder: trying.folder, skip: run.next(), ...(only && { only }) };
    const ended = await runOnce(run, place, trying, job, mark);
    if (run.isOver || run.refused.length > 0) {
      return run;
    }
    await place.clean(mark).catch(() => run.left.push(`check_${mark}`));
    if (!run.lose(ended)) {
      return run;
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

const whereOf = ({ owner, name, collection }: TriedField) =>
  `${owner}: collections["${collection}"].fields["${name.slice(collection.length + 1)}"]`;

export function rareProblem(field: TriedField, all: readonly Having<Place>[]): readonly Difference[] {
  const [first] = all;
  if (first === undefined) {
    return [];
  }
  const { entry } = first;
  const { owner, name } = field;
  const thing = comparedThing(
    all.map((one) => one.entry),
    field.isUnique,
  );
  return [
    {
      ...{ code: "conformance.different", thing, owner, name, says: `${name} ${says[thing]}.` },
      ...("asked" in entry && { sent: entry.asked.sent }),
      where: [whereOf(field)],
      ...{ answers: answersOf(all), fix: differentFix },
    },
  ];
}

const nameOf = ({ name, version }: Place) => `${name} ${version}`;

function lostProblem(place: Place, { field, isOpen, isLate, error }: Lost, limitMs: number): Difference {
  const at = isOpen ? "between two fields, or while the app closed" : "before the app was open";
  const says = isLate
    ? `After ${limitMs / 1000} seconds, ${field === undefined ? "the process had not gone on" : `${field.name} was not over`}`
    : `The process ended ${field === undefined ? at : `before ${field.name} was over`}`;
  return {
    ...{ code: "conformance.no_answer", thing: "The rare values", says: `${says} on ${nameOf(place)}.` },
    ...(field !== undefined && { owner: field.owner, name: field.name }),
    where: [field === undefined ? "app.config.json" : whereOf(field)],
    ...(error !== "" && { answers: [{ name: place.name, version: place.version, answer: error }] }),
    fix: "find out what the app waits for when it saves or reads a record, or what ends the process.",
  };
}

/** Setups at the same time. With one there is nothing to compare. Another `file` only in our own tests. */
export async function tryRareValues(
  folder: string,
  places: readonly Place[],
  limitMs: number,
  file = runsIn,
): Promise<RareTests> {
  const left = new Map<Place, readonly string[]>();
  if (places.length < 2) {
    return { found: [], untested: [], collections: 0, left };
  }
  const tried = async (place: Place, only?: readonly string[]) => {
    const run = await runOn(place, { folder, limitMs, file }, only);
    if (run.left.length > 0) {
      left.set(place, [...(left.get(place) ?? []), ...run.left]);
    }
    return run;
  };
  const runs = new Map(await Promise.all(places.map(async (place) => [place, await tried(place)] as const)));
  const all = [...runs.values()];
  const fields = new Map(all.flatMap((run) => [...run.fields]));
  const compared = await compareRuns(
    new Map([...runs].map(([place, { written }]) => [place, written])),
    async (place, names) => (await tried(place, names)).written,
    {
      problemOf(name, having) {
        const field = fields.get(name);
        return field === undefined ? [] : rareProblem(field, having);
      },
      untestedOf: (name) => ({ owner: fields.get(name)?.owner ?? "app", name }),
    },
  );
  const untested = new Map(all.flatMap((run) => run.untested).map((one) => [`${one.name} ${one.why}`, one]));
  const triedIn = (run: Run) => {
    const names = [...run.over].filter((name) => !run.untested.some((one) => one.name === name));
    return new Set(names.map((name) => fields.get(name)?.collection)).size;
  };
  return {
    found: [
      ...[...runs].flatMap(([place, { lost }]) => lost.map((one) => lostProblem(place, one, limitMs))),
      // Each setup hears the same of an app that cannot be opened.
      ...(all.find(({ refused }) => refused.length > 0)?.refused ?? []).map((problem) => ({ problem })),
      ...outsideIn(all, folder),
      ...compared.found,
    ],
    untested: [...untested.values(), ...compared.untested],
    collections: Math.min(...all.map(triedIn)),
    left,
  };
}

/** Each place once. */
function outsideIn(all: readonly Run[], folder: string): readonly Difference[] {
  const calls = new Map(all.flatMap(({ outside }) => outside).map((call) => [placeOf(call, folder), call]));
  return [...calls].map(([where, { what }]) => ({
    ...{ code: "test.outside_call", thing: "The rare values", says: `${outsideSays[what]}.`, where: [where] },
    fix: "put a plugin in its place that gives the answer without a network.",
  }));
}
