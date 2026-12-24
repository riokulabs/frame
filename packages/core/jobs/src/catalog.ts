// Reads and validates the jobs of an app and its plugins. Every mistake is reported at once, before the app starts.
import {
  type Author,
  checkFields,
  checkRole,
  definitionPlace,
  entriesOf,
  type Form,
  inside,
  isPlain,
  type makeCatalog,
  Report,
  readFields,
  readObject,
  toProblems,
  withoutSecret,
} from "@unpublished/actions";
import { type CatalogField, type JobDefinition, safeText, safeValue } from "@unpublished/contracts";

type Model = Parameters<typeof makeCatalog>[0];

/** A job whose definition has no mistake. */
export interface KnownJob {
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly name: string;
  readonly summary: string;
  readonly input: Readonly<Record<string, CatalogField>>;
  readonly runsAs?: string;
  /** How often it is tried, or for how many seconds. */
  readonly until: { readonly tries: number } | { readonly seconds: number };
  readonly run: JobDefinition["run"];
}
export interface JobProblem {
  readonly code: "job.invalid_definition" | "job.duplicate_name";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
/** The owner of each job, by its name. A job with a mistake is here too, so that the action that names it gets no second error. */
export type JobNames = ReadonlyMap<string, string>;

const [mostTries, mostSeconds] = [10, 604_800]; // 7 days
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

const wholeTo = (most: number, what: string): Form => ({
  expected: `a whole number from 1 to ${most}${what}`,
  fits: (value) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most,
});

/** In the order in which problems are named. */
function formsFor(owner: string) {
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
    summary: {
      expected: "a text with at least one character that is not a space",
      isNeeded: true,
      fits: (value) => typeof value === "string" && value.trim() !== "",
    },
    input: { expected: "an object with fields", isNeeded: true, fits: isPlain },
    run: { expected: "a function", isNeeded: true, fits: (value) => typeof value === "function" },
    runsAs: { expected: "the name of a role", fits: (value) => typeof value === "string" },
    tries: wholeTo(mostTries, ""),
    tryFor: wholeTo(mostSeconds, ", in seconds"),
  } satisfies Record<string, Form>;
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
): { readonly names: JobNames } & (
  | { readonly ok: true; readonly jobs: ReadonlyMap<string, KnownJob> }
  | { readonly ok: false; readonly problems: readonly JobProblem[] }
) {
  const all = authors.flatMap((author) => author.definitions.map((_, index) => readJob(model, author, index)));
  const named = all.flatMap(({ name, author: { owner } }) => (name === undefined ? [] : [[name, owner] as const]));
  const names = new Map(named);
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
      code: code === "action.duplicate_name" ? ("job.duplicate_name" as const) : ("job.invalid_definition" as const),
      message,
      where,
      fix,
    }));
    return { ok: false, problems, names };
  }
  return { ok: true, names, jobs: new Map(all.flatMap(({ job }) => (job === undefined ? [] : [[job.name, job]]))) };
}

function readJob(model: Model, author: Author, index: number): Read {
  try {
    return read(model, author, index, author.definitions[index]);
  } catch {
    // Only a proxy throws here. It is no definition, wherever in it that happened.
    return read(model, author, index, undefined);
  }
}

function read(model: Model, author: Author, index: number, definition: unknown): Read {
  const forms = formsFor(author.owner);
  const given = entriesOf(definition)?.get("name");
  const name = isNameOf(author.owner, given) ? given : undefined;
  const report = new Report(name === undefined ? [] : [name], "The job");
  const place = definitionPlace(author, index, name, "jobs");
  if (!isPlain(definition)) {
    const exported = author.exports?.[index];
    const what = exported === undefined ? "has a wrong form" : `of the export ${safeText(exported)} has a wrong form`;
    report.refuse(place, what, "write what defineJob gives");
    return { author, index, report };
  }
  const known = Object.keys(forms);
  const at = (entry: keyof typeof forms) => inside(place, entry, known);
  if (isPlain(given)) {
    // `defineJob({ ... })`: every other entry stands in the place of the name.
    report.refuse(at("name"), "is missing", 'write it first, before the object: defineJob("ticket.confirm", { ... })');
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
  readonly at: (entry: keyof ReturnType<typeof formsFor>) => ReturnType<typeof inside>;
}

/** Gives the job if none of its entries has a mistake. Otherwise the report has them all. */
function readEntries(model: Model, author: Author, { definition, name, report, at, place }: Definition) {
  const good = readObject(report, place, definition, formsFor(author.owner));
  const input = readFields(report, "input", at("input"), (good.get("input") ?? {}) as object);
  const [tries, seconds, runsAs] = [good.get("tries"), good.get("tryFor"), good.get("runsAs")];
  const role = typeof runsAs === "string" ? { runsAs } : {};
  checkFields({ input, output: new Map(), report }, model);
  checkRole({ author, input, report, ...role }, at("runsAs"));
  for (const { place: field } of [...input.values()].filter((one) => one.field.settings["target"] === true)) {
    report.refuse(field, "is a target, and a job has none", "write id(…) in place of target(…)");
  }
  if (input.has("expectedEditVersion")) {
    const field = inside(at("input"), "expectedEditVersion", [...input.keys()]);
    report.refuse(field, "is what a caller has seen of a record, and nobody calls a job", "take it out");
  }
  if (tries !== undefined && seconds !== undefined) {
    report.refuse(at("tryFor"), 'stands beside "tries"', "keep one of them");
  }
  if (name === undefined || report.found.length > 0) {
    return undefined;
  }
  const job: KnownJob = {
    owner: author.owner,
    name,
    summary: String(good.get("summary")),
    ...role,
    input: Object.fromEntries([...input].map(([field, one]) => [field, one.field])),
    until: seconds === undefined ? { tries: Number(tries ?? mostTries) } : { seconds: Number(seconds) },
    run: good.get("run") as JobDefinition["run"],
  };
  return job;
}

/** An action may have the same name. Two authors cannot meet: each name begins with its owner. */
function noteTwice(all: readonly Read[]): void {
  for (const [name, jobs] of Map.groupBy(all, (one) => one.name)) {
    const [first, ...others] = jobs.map(({ author, index }) => {
      const known = Object.keys(formsFor(author.owner));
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
