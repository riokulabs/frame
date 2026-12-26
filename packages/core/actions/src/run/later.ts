// The jobs that the code of an action enqueues with `ctx.later`. They are saved with the action, or not at all.
import type { Asker, Principal } from "@unpublished/access";
import {
  type ActionContext,
  type Actions,
  type CatalogAction,
  type CatalogField,
  type Checked,
  type Json,
  safeText,
  safeValue,
  secondsOf,
} from "@unpublished/contracts";
import type { NamedRecord, NewJob, Save } from "@unpublished/data";
import { inputChecker } from "../input/input.ts";
import { withAmounts } from "./amounts.ts";
import { failure } from "./answer.ts";
import { type Chain, chainWith, refuseChain } from "./chain.ts";
import type { ActionReport } from "./make-runner.ts";
import { bearersOf, namesIn, readBy } from "./names.ts";
import { Ended, type World } from "./perform.ts";

/** What the runner has to know of each job, by its name. */
export type JobInputs = ReadonlyMap<string, EnqueuedJob>;
export interface EnqueuedJob {
  /** What `job` gave, and not a copy of it: code hands over this object. */
  readonly definition: object;
  readonly input: Readonly<Record<string, CatalogField>>;
  /** `app`, or the key of a plugin, whose jobs run with its own role. Absent: the app. */
  readonly owner?: string;
  readonly runsAs?: string;
}

/** Whether it runs with a role of its own, and not for whoever caused it. */
export const jobHasRole = ({ runsAs, owner = "app" }: Pick<EnqueuedJob, "runsAs" | "owner">): boolean =>
  runsAs !== undefined || owner !== "app";

/** The report has the code. */
class NotEnqueued extends Error {
  readonly code: "job.needs_role" | "job.unknown" | "action.write_not_allowed";

  constructor(code: NotEnqueued["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** Only for what code gives. */
export function jobInputChecker(jobs: ReadonlyMap<string, Pick<EnqueuedJob, "input">>): Actions["checkInput"] {
  const check = inputChecker(
    [...jobs].map(([name, { input }]) => ({ name, input, source: "code", takesVersion: false })),
  );
  return (name, given) => check(name, withAmounts(jobs.get(name)?.input ?? {}, given));
}

const mostJobs = 100;
const mostBytes = 16_384;
const mostSeconds = 31_622_400; // 366 days

/** Finds a job by the object that code hands over. Its name says nothing: anybody can write an object with any name. */
type KnownJob = EnqueuedJob & { readonly name: string };
export type FindJob = (definition: unknown) => KnownJob | undefined;
export function jobFinder(jobs: JobInputs): FindJob {
  const known = new Map<unknown, KnownJob>([...jobs].map(([name, job]) => [job.definition, { ...job, name }]));
  return (definition) => known.get(definition);
}

/** A record that the input of a job names, and that somebody has to be allowed to read before the job is saved. */
interface ToLookUp {
  readonly record: NamedRecord;
  readonly job: string;
  /** The field, and where in it, such as "devices[1]". */
  readonly place: string;
  readonly field: string;
  readonly by: Author;
}
/** Whose code it is that calls `later`. */
type Author = Pick<CatalogAction, "name" | "owner">;

export interface Enqueued {
  /** For the action itself and for each one that it calls. */
  readonly later: (by: Author, ...given: Parameters<ActionContext["later"]>) => void;
  readonly jobs: readonly NewJob[];
  readonly named: readonly ToLookUp[];
}

interface Enqueuing {
  readonly asker: Asker;
  /** The ID of the secret with which a token asks. The job ends with it. */
  readonly secret: string | undefined;
  /** The person who asks, with the roles of now, or the role of a route in which nobody is signed in. */
  readonly asking: readonly Principal[];
  /** The number of the request. */
  readonly request: string;
  /** Of the job that runs this action. */
  readonly chain: Chain | undefined;
}

/** For one try. The next one begins with an empty list, so a job is never there twice. */
export function enqueuedBy(
  world: Pick<World, "checkJob" | "findJob" | "report">,
  { asker, asking, secret, request, chain: before }: Enqueuing,
): Enqueued {
  const { checkJob, findJob } = world;
  const jobs: NewJob[] = [];
  const named: ToLookUp[] = [];
  return {
    jobs,
    named,
    later(by, definition, given, options) {
      const known = knownFor(by, findJob, definition);
      const job = safeValue(known.name);
      if (asker.kind === "token" && secret === undefined) {
        throw new TypeError("Nobody said which secret of the token asks, so the job could not end with it.");
      }
      // The role of a route is no person, and it is not handed on.
      if (asker.kind !== "member" && asker.kind !== "token" && !jobHasRole(known)) {
        const text = `Nobody is signed in here, so the job ${job} runs for nobody. Give it runsAs.`;
        throw new NotEnqueued("job.needs_role", text);
      }
      const after = secondsIn(options, job);
      const { values, input } = checkedInput(checkJob, known, given);
      if (jobs.length === mostJobs) {
        throw new RangeError(`One action enqueues ${mostJobs} jobs at most, together with the actions that it calls.`);
      }
      const chain = before && (chainWith(before, known.name) ?? refuseChain(world, by.name, before, known.name));
      jobs.push({
        ...{ name: known.name, input, after, asker, request },
        ...(secret !== undefined && { secret }),
        ...(chain && { chain }),
      });
      if (jobHasRole(known)) {
        named.push(...recordsIn(by, known, values, asking));
      }
    },
  };
}

function checkedInput(checkJob: Actions["checkInput"], { name }: KnownJob, given: unknown) {
  const job = safeValue(name);
  const checked = checkJob(name, given);
  if (!checked.ok) {
    const faults = checked.code === "input.invalid" ? checked.faults : [];
    const texts = faults.map(({ field, message }) => (field === undefined ? message : `${field}: ${message}`));
    throw new TypeError(`The job ${job} gets a wrong input. ${texts.join(" ")}`);
  }
  const input = JSON.stringify(checked.values);
  if (Buffer.byteLength(input) > mostBytes) {
    throw new RangeError(`The input of the job ${job} has more than ${mostBytes} bytes as JSON. Give it an ID.`);
  }
  return { values: checked.values, input: JSON.parse(input) as Json };
}

/** Of a job that has a role of its own. */
function recordsIn(by: Author, job: KnownJob, values: Checked["values"], asking: readonly Principal[]): ToLookUp[] {
  const names = namesIn(job, values);
  // Never with the `runsAs` of the code: it could hand on what is hidden from whoever asks. A plugin gets only records
  // that the app has opened to it as well.
  const readers = by.owner === "app" ? asking : bearersOf({ heldTo: `${by.owner}.system` }, asking);
  return readBy(names, job, readers).map((record, index) => ({
    ...{ record, job: job.name, place: names[index]?.place ?? "", field: names[index]?.field ?? "", by },
  }));
}

function knownFor(by: Author, findJob: FindJob, definition: unknown): KnownJob {
  const known = findJob(definition);
  if (known === undefined) {
    const what =
      typeof definition === "string" ? `the text ${safeValue(definition)}` : "something that is no job of this app";
    const text = `${by.name} calls later with ${what}. Import the job that a file exports, and hand that over.`;
    throw new NotEnqueued("job.unknown", text);
  }
  const { name, owner = "app" } = known;
  if (owner !== by.owner) {
    const text = `${by.name} enqueues ${safeText(name)}, a job of ${safeText(owner)}. Only the code of ${safeText(owner)} may do that.`;
    throw new NotEnqueued("action.write_not_allowed", text);
  }
  return known;
}

const keyOf = ({ collection, id, readers }: NamedRecord) => JSON.stringify([collection, id, readers]);

/**
 * Ends the action if one of these records is hidden from those who have to be allowed to read it. `found` are the records
 * that the request itself named, and that were there for their readers when the action began. They are not looked up again:
 * whoever closes something can lose sight of it by that, and the job that tells others of it still has to run.
 */
export async function refuseHidden(
  { report }: Pick<World, "report">,
  save: Pick<Save, "missing">,
  named: readonly ToLookUp[],
  found: readonly NamedRecord[],
): Promise<void> {
  const known = new Set(found.map(keyOf));
  const others = named.filter(({ record }) => !known.has(keyOf(record)));
  const [first] = others.length === 0 ? [] : await save.missing(others.map(({ record }) => record));
  const hidden = first === undefined ? undefined : others[first];
  if (hidden !== undefined) {
    report({ action: hidden.by.name, error: new Error("data.not_found"), known: causeOfHidden(hidden) });
    throw new Ended(failure("data.not_found"));
  }
}

/** For the report. The caller hears nothing of it, because they did not send the input of the job. */
function causeOfHidden({ by, job, place, field }: ToLookUp): NonNullable<ActionReport["known"]> {
  const asRole = "or write asRole: true at this field, if the job may have the record all the same";
  return {
    what: `gave the job ${safeText(job)} a record in ${safeText(place)} that whoever asked may not read, or that is not there`,
    job,
    field,
    fix: `hand over only what they may read${by.owner === "app" ? `, ${asRole}` : ""}. Nothing was saved.`,
  };
}

function secondsIn(options: Parameters<ActionContext["later"]>[2], job: string): number {
  const { after } = options ?? {};
  const seconds = after === undefined ? 0 : secondsOf(after);
  if (seconds === undefined || seconds > mostSeconds) {
    throw new TypeError(`The job ${job} needs a time up to 366 days as "after", such as "2 hours".`);
  }
  return seconds;
}
