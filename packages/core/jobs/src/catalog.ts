// Reads and validates the jobs of an app and its plugins. Every mistake is reported at once, before the app starts.
import {
  type Author,
  checkFields,
  checkRole,
  definitionPlace,
  entriesOf,
  entryAt,
  type Form,
  type Forms,
  inside,
  isPlain,
  type makeCatalog,
  markOf,
  Report,
  readFields,
  readObject,
  readRoundsAt,
  roundsForm,
  toProblems,
  withoutSecret,
} from "@unpublished/actions";
import {
  type CatalogField,
  type JobDefinition,
  type Rounds,
  safeText,
  safeValue,
  secondsOf,
} from "@unpublished/contracts";

import { readTimes, textOf } from "./times/times.ts";

type Model = Parameters<typeof makeCatalog>[0];

/** A job whose definition has no mistake. */
export interface KnownJob {
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly name: string;
  readonly input: Readonly<Record<string, CatalogField>>;
  readonly runsAs?: string;
  /** How often it is tried, or for how many seconds. */
  readonly until: { readonly tries: number } | { readonly seconds: number };
  /** How many jobs may follow from the request, for the chain that begins here. */
  readonly upTo?: number;
  readonly rounds: Rounds;
  /** Of work at fixed times: its times with their zone, as the text that the database keeps. */
  readonly schedule?: { readonly says: string };
  /** What it changes. Absent: it only reads. */
  readonly writes?: readonly string[];
  readonly run: JobDefinition["run"];
}
export interface JobProblem {
  readonly code: "job.invalid_definition" | "job.duplicate_name" | "job.invalid_schedule";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
const [mostTries, mostSeconds] = [10, 604_800]; // 7 days
const mostFollowing = 10_000_000;
const mostWord = 40;
/** Of a collection, which need not exist, and of what the job does. */
const [ofCollection, ofJob] = [/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/, /^[a-z][a-zA-Z0-9]*$/];

function isNameOf(owner: string, value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const start = owner === "app" ? "" : `${owner}.`;
  const [collection = "", word = "", ...others] = value.slice(start.length).split(".");
  const isShort = collection.length <= mostWord && word.length <= mostWord;
  return value.startsWith(start) && others.length === 0 && isShort && ofCollection.test(collection) && ofJob.test(word);
}

const wholeTo = (most: number): Form => ({
  expected: `a whole number from 1 to ${most}`,
  fits: (value) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most,
});

type Entry =
  | keyof Pick<JobDefinition, "name" | "input" | "run" | "writes" | "calls" | "emits" | "rounds" | "runsAs" | "tries">
  | "tryFor"
  | "times"
  | "zone"
  | "upTo"
  | "kind";
const needed = { isNeeded: true } as const;
/** `readTimes` says what is wrong with it. */
const anything: Form = { expected: "a text", fits: () => true };

/** What is in it, the action of the job says: it is checked like every other one. */
const listOf = (what: string, example: string): Form => ({
  expected: `a list of ${what}, such as [${safeValue(example)}]`,
  fits: Array.isArray,
});

/** In the order in which problems are named. `isEvery`: work at fixed times, which nobody gives an input. */
function formsFor(owner: string, isEvery: boolean): Readonly<Partial<Record<Entry, Form>>> {
  const example = `${owner === "app" ? "" : `${owner}.`}ticket.confirm`;
  const name = `${owner === "app" ? "" : "the key of the plugin, a dot, "}a collection, a dot and a word`;
  const expected = `${name}, such as ${safeValue(example)}`;
  return {
    name: {
      expected,
      isNeeded: true,
      fits: (value) => isNameOf(owner, value),
      explain: (value) =>
        typeof value === "string"
          ? { what: `is ${safeValue(value)}, and no job here can have that name`, fix: `write ${expected}` }
          : undefined,
    },
    ...(!isEvery && { input: { expected: "an object with fields", fits: isPlain } }),
    run: { expected: "a function", isNeeded: true, fits: (value) => typeof value === "function" },
    writes: listOf("collections or fields", "ticket"),
    calls: listOf("actions", "ticket.close"),
    emits: listOf("events", "ticket.closed"),
    rounds: roundsForm,
    runsAs: { expected: "the name of a role", ...(isEvery && needed), fits: (value) => typeof value === "string" },
    tries: wholeTo(mostTries),
    tryFor: {
      expected: 'a time up to 7 days, such as "2 hours"',
      fits: (value) => (secondsOf(value) ?? Number.POSITIVE_INFINITY) <= mostSeconds,
    },
    ...(isEvery ? { times: anything, zone: anything } : { upTo: wholeTo(mostFollowing) }),
    kind: markOf("job"),
  };
}

interface Read {
  readonly author: Author;
  readonly index: number;
  readonly name?: string;
  readonly report: Report;
  /** Only without a mistake. */
  readonly job?: KnownJob;
}

/** Every job, or every mistake in the definitions, without the text of one in which `holdsSecret` finds something. */
export function makeJobs(
  model: Model,
  authors: readonly Author[],
  holdsSecret: (text: string) => boolean = () => false,
):
  | { readonly ok: true; readonly jobs: ReadonlyMap<string, KnownJob> }
  | { readonly ok: false; readonly problems: readonly JobProblem[] } {
  const all = authors.flatMap((author) => author.definitions.map((_, index) => readJob(model, author, index)));
  noteTwice(all);
  const found = all.flatMap(({ author, index, report }) =>
    withoutSecret(report.found, {
      given: [author.definitions[index], author.exports?.[index]],
      holdsSecret,
      place: definitionPlace(author, index, undefined, "jobs"),
    }),
  );
  if (found.length > 0) {
    const problems = toProblems(found).map(({ code, message, where, fix }) => ({
      code: codeOf(code),
      message,
      where,
      fix,
    }));
    return { ok: false, problems };
  }
  return { ok: true, jobs: new Map(all.flatMap(({ job }) => (job === undefined ? [] : [[job.name, job]]))) };
}

function codeOf(code: string): JobProblem["code"] {
  if (code === "action.duplicate_name") {
    return "job.duplicate_name";
  }
  return code === "job.invalid_schedule" ? code : "job.invalid_definition";
}

function readJob(model: Model, author: Author, index: number): Read {
  try {
    return read(model, author, index, author.definitions[index]);
  } catch {
    // Only a proxy throws here. It is no definition, wherever in it that happened.
    return read(model, author, index, undefined);
  }
}

/** `every` always writes the times, also those that are missing. */
const isSchedule = (definition: unknown) => isPlain(definition) && Object.hasOwn(definition, "times");

function read(model: Model, author: Author, index: number, definition: unknown): Read {
  const isEvery = isSchedule(definition);
  const forms = formsFor(author.owner, isEvery);
  const given = entriesOf(definition)?.get("name");
  const name = isNameOf(author.owner, given) ? given : undefined;
  const report = new Report(name === undefined ? [] : [name], "The job");
  const place = definitionPlace(author, index, name, "jobs");
  if (!isPlain(definition)) {
    const exported = author.exports?.[index];
    const what = exported === undefined ? "has a wrong form" : `of the export ${safeText(exported)} has a wrong form`;
    report.refuse(place, what, "write what job gives");
    return { author, index, report };
  }
  const known = Object.keys(forms);
  const at = (entry: Entry) => inside(place, entry, known);
  if (isPlain(given)) {
    // `job({ ... })`: every other entry stands in the place of the name.
    report.refuse(at("name"), "is missing", 'write it first, before the object: job("ticket.confirm", { ... })');
    return { author, index, report };
  }
  const job = readEntries(model, author, { definition, name, report, at, place });
  return { author, index, report, ...(name !== undefined && { name }), ...(job && { job }) };
}

interface Definition {
  readonly definition: object;
  /** Absent if it is wrong. The report has that already. */
  readonly name: string | undefined;
  readonly report: Report;
  readonly place: ReturnType<typeof definitionPlace>;
  readonly at: (entry: Entry) => ReturnType<typeof inside>;
}

/** What an ID can say in an action, and not in every job. */
function refuseSettings(
  report: Report,
  input: ReturnType<typeof readFields>,
  isOfApp: boolean,
  hasRole: boolean,
): void {
  for (const { place, field } of input.values()) {
    if (field.settings["asRole"] === true && !(isOfApp && hasRole)) {
      const what = "is only for a job of the app with runsAs, because only there the app chose the role";
      const at = inside(place, "asRole", ["collection", "target", "asRole"]);
      report.refuse(at, what, `take asRole out${isOfApp ? ", or write runsAs" : ""}`);
    }
    if (field.settings["target"] === true) {
      report.refuse(place, "is a target, and a job has none", "write id(…) in place of target(…)");
    }
  }
}

/** When it is due. Says each mistake in the times and in the zone. */
function readSchedule({ report, place, at }: Definition, good: ReadonlyMap<string, unknown>, isOfApp: boolean) {
  if (!isOfApp) {
    report.refuse(place, "has fixed times, which are not possible in a plugin yet", "write it in the app");
  }
  const [times, zone] = [good.get("times"), good.get("zone")];
  const read = readTimes(times, zone);
  if (!read.ok) {
    for (const { at: path, message, fix } of read.problems) {
      const [, index] = /^times\[(\d+)\]$/.exec(path) ?? [];
      const own = at(path === "zone" ? "zone" : "times");
      const what = message.replace(/^(".*") (?=is |has |stands )/, "is $1, which ").replace(/\.$/, "");
      const where = index === undefined ? own : entryAt(own, Number(index));
      report.refuse(where, what, fix.replace(/\.$/, ""), "job.invalid_schedule");
    }
    return undefined;
  }
  return { says: textOf(times as string | readonly string[], read.times.zone) };
}

/** What each entry can say depends on the others. */
function refuseBeside(report: Report, at: Definition["at"], good: ReadonlyMap<string, unknown>): void {
  if (good.has("tries") && good.has("tryFor")) {
    report.refuse(at("tryFor"), 'stands beside "tries"', "keep one of them");
  }
  for (const entry of ["calls", "emits"] as const) {
    if (!good.has("writes") && good.has(entry)) {
      report.refuse(at(entry), "is only for a job with writes", "add writes, or take it out");
    }
  }
}

/** Gives the job if none of its entries has a mistake. Otherwise the report has them all. */
function readEntries(model: Model, author: Author, { definition, name, report, at, place }: Definition) {
  const isEvery = isSchedule(definition);
  const good = readObject(report, place, definition, formsFor(author.owner, isEvery) as Forms);
  const input = readFields(report, "input", at("input"), (good.get("input") ?? {}) as object);
  const [tries, seconds, runsAs] = [good.get("tries"), secondsOf(good.get("tryFor")), good.get("runsAs")];
  const role = typeof runsAs === "string" ? { runsAs } : {};
  const rounds = readRoundsAt(report, at("rounds"), good.get("rounds"));
  checkFields({ input, output: new Map(), report }, model);
  if (typeof runsAs === "string") {
    checkRole({ author, input, report, runsAs }, at("runsAs"));
  }
  refuseSettings(report, input, author.owner === "app", runsAs !== undefined);
  refuseBeside(report, at, good);
  const schedule = isEvery
    ? readSchedule({ definition, name, report, at, place }, good, author.owner === "app")
    : undefined;
  const writes = good.get("writes") as readonly string[] | undefined;
  if (name === undefined || report.found.length > 0) {
    return undefined;
  }
  const job: KnownJob = {
    owner: author.owner,
    name,
    ...role,
    input: Object.fromEntries([...input].map(([field, one]) => [field, one.field])),
    until: seconds === undefined ? { tries: Number(tries ?? mostTries) } : { seconds },
    ...(good.has("upTo") && { upTo: Number(good.get("upTo")) }),
    rounds,
    ...(schedule && { schedule }),
    ...(writes && { writes }),
    run: good.get("run") as JobDefinition["run"],
  };
  return job;
}

/** An action may have the same name. Two authors cannot meet: each name begins with its owner. */
function noteTwice(all: readonly Read[]): void {
  for (const [name, jobs] of Map.groupBy(all, (one) => one.name)) {
    const [first, ...others] = jobs.map(({ author, index }) => {
      const known = Object.keys(formsFor(author.owner, false));
      return inside(definitionPlace(author, index, name, "jobs"), "name", known);
    });
    if (name !== undefined && first !== undefined && others.length > 0) {
      jobs[0]?.report.found.push({
        code: "action.duplicate_name",
        actions: [name],
        places: [first, ...others],
        message: `name is ${safeText(name)}, and this job exists more than once.`,
        fix: "rename one.",
      });
    }
  }
}
