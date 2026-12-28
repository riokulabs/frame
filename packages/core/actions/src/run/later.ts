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
import { type Chain, linksAfter, refuseChain } from "./chain.ts";
import type { ActionReport } from "./make-runner.ts";
import { bearersOf, namesIn, readBy } from "./names.ts";
import { Ended, HiddenFromJob, type RunningJob, type World } from "./perform.ts";

/** What the runner has to know of each job, by its name. */
export type JobInputs = ReadonlyMap<string, EnqueuedJob>;
export interface EnqueuedJob {
  /** What `job` gave, and not a copy of it: code hands over this object. */
  readonly definition: object;
  readonly input: Readonly<Record<string, CatalogField>>;
  /** `app`, or the key of a plugin, whose jobs run with its own role. Absent: the app. */
  readonly owner?: string;
  readonly runsAs?: string;
  /** Only for work at fixed times, which nobody else starts. */
  readonly schedule?: object;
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

/** Of one action, and of one job that changes records, together with the actions that it runs. */
export const mostJobs = 100;
/** What one `on` starts for one event, and what all of them start for one change. */
const [mostOfEvent, mostFollowed] = [10, 10_000];
/** Of all inputs together, as JSON. They are in memory until the end. */
const mostText = 8_000_000;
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
export interface ToLookUp {
  readonly record: NamedRecord;
  readonly job: string;
  /** The field, and where in it, such as "devices[1]". */
  readonly place: string;
  readonly field: string;
  readonly by: Author;
}
/** Whose code it is that calls `later`. */
export type Author = Pick<CatalogAction, "name" | "owner">;

export interface Enqueued {
  /** For the action itself and for each one that it calls. */
  readonly later: (by: Author, ...given: Parameters<ActionContext["later"]>) => void;
  readonly jobs: readonly NewJob[];
  readonly named: () => readonly ToLookUp[];
  /** For one `on` and one event. Its jobs stand behind the others, with a count of their own. */
  readonly after: (event: Followed) => Following;
}
export interface Followed {
  /** The action that runs, for the report. */
  readonly action: string;
  readonly event: string;
  readonly record: string;
  /**
   * Whether this change changed the record, or gave it to these readers before. Then nobody looks it up: by the change, they
   * may not be able to read it any more.
   */
  readonly isKnown: (record: NamedRecord) => boolean;
  /** Whose code named the event. Its rights count when another record is looked up. */
  readonly owner: string;
  /** Whose code follows it: only jobs of the same owner can start. */
  readonly follower: string;
}
export interface Following {
  readonly later: ActionContext["later"];
  readonly named: () => readonly ToLookUp[];
}

interface Enqueuing {
  readonly asker: Asker;
  /** The ID of the secret with which a token asks. The job ends with it. */
  readonly secret: string | undefined;
  /**
   * The person who asks, with the roles of now, or the role of a route in which nobody is signed in, or that of a job. It is asked
   * for when the records are looked up.
   */
  readonly asking: () => readonly Principal[];
  /** The number of the request. */
  readonly request: string;
  /** The job whose code this is, or that runs this action, and its chain. */
  readonly from?: { readonly name: string; readonly chain: Chain; readonly job: RunningJob } | undefined;
  readonly most: number;
}

/** For one try. The next one begins with an empty list, so a job is never there twice. */
export function enqueuedBy(
  world: Pick<World, "checkJob" | "findJob" | "report">,
  { asking, request, from, most, ...whoever }: Enqueuing,
): Enqueued {
  const { checkJob, findJob } = world;
  // A job hands on who caused it, and never its role: nobody has given that to the next one.
  const { asker, secret } = { secret: undefined, ...(from?.job.startedBy ?? whoever) };
  const jobs: NewJob[] = [];
  const links = from && linksAfter(from.chain, from.name);
  /** What a job gets because another one starts it. A second one of the same name can change the first. */
  const linked = (by: string, name: string, isOwn: boolean): Pick<NewJob, "chain" | "upTo"> => {
    if (from === undefined || links === undefined) {
      return {};
    }
    const chain = links.next(name, isOwn, jobs.length) ?? refuseChain(world, by, from.chain, name);
    const corrected = links.corrected();
    const before = corrected && jobs[corrected.place];
    if (corrected && before) {
      jobs[corrected.place] = { ...before, chain: corrected.chain };
    }
    const { upTo } = from.job;
    return { chain, ...(upTo !== undefined && { upTo }) };
  };
  let text = 0;
  let followed = 0;
  /** `count` is of all that shares a limit. */
  const enqueue = (by: Author, isOwn: boolean, count: () => void, given: Parameters<ActionContext["later"]>) => {
    const [definition, input, options] = given;
    const known = knownFor(by, findJob, definition);
    refuseForNobody(known, asker, secret);
    const after = secondsIn(options, safeValue(known.name));
    const checked = checkedInput(checkJob, known, input);
    count();
    text += JSON.stringify(checked.input).length;
    if (text > mostText) {
      throw new RangeError(`The inputs of all jobs together have more than ${mostText} characters as JSON.`);
    }
    jobs.push({
      ...{ name: known.name, input: checked.input, after, asker, request },
      ...(secret !== undefined && { secret }),
      ...linked(by.name, known.name, isOwn),
    });
    return { known, values: checked.values };
  };
  const own = listing();
  const countOwn = () => {
    if (jobs.length - followed === most) {
      throw new RangeError(
        `One ${most === mostJobs ? "action" : "job"} enqueues ${most} jobs at most, with all that it calls.`,
      );
    }
  };
  return {
    jobs,
    named: own.named,
    later(by, ...given) {
      const { known, values } = enqueue(by, by.name === from?.name, countOwn, given);
      own.add(known, () => recordsIn(by, known, values, asking()));
    },
    after({ action, event, record, isKnown, owner, follower }) {
      let started = 0;
      const { named, add } = listing();
      const count = () => {
        if (started === mostOfEvent) {
          throw new RangeError(`One "on" starts ${mostOfEvent} jobs at most for one event, and this is ${event}.`);
        }
        if (followed === mostFollowed) {
          throw new RangeError(`One change is followed by ${mostFollowed} jobs at most.`);
        }
        started += 1;
        followed += 1;
      };
      return {
        named,
        later(...given) {
          const { known, values } = enqueue({ name: action, owner: follower }, false, count, given);
          add(known, () =>
            recordsIn({ name: action, owner }, known, values, asking(), follower).filter(
              (one) => one.record.id !== record || !isKnown(one.record),
            ),
          );
        },
      };
    },
  };
}

/** The records that some jobs name. Those without a role of their own run for whoever asked, so nobody has to look. */
function listing() {
  const named: (() => readonly ToLookUp[])[] = [];
  return {
    named: () => named.flatMap((records) => records()),
    add(known: KnownJob, records: () => readonly ToLookUp[]) {
      if (jobHasRole(known)) {
        named.push(records);
      }
    },
  };
}

function refuseForNobody(known: KnownJob, { kind }: Asker, secret: string | undefined): void {
  if (kind === "token" && secret === undefined) {
    throw new TypeError("Nobody said which secret of the token asks, so the job could not end with it.");
  }
  // The role of a route is no person, and it is not handed on.
  if (kind !== "member" && kind !== "token" && !jobHasRole(known)) {
    const text = `Nobody is signed in here, so the job ${safeValue(known.name)} runs for nobody. Give it runsAs.`;
    throw new NotEnqueued("job.needs_role", text);
  }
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
function recordsIn(
  by: Author,
  job: KnownJob,
  values: Checked["values"],
  asking: readonly Principal[],
  follower = by.owner,
): ToLookUp[] {
  const names = namesIn(job, values);
  // Never with the `runsAs` of the code: it could hand on what is hidden from whoever asks. A plugin gets only records
  // that the app has opened to it as well. For an event, that holds for whoever named it and for whoever follows it.
  const plugins = [...new Set([by.owner, follower])].filter((owner) => owner !== "app");
  const readers = plugins.reduce((all, owner) => bearersOf({ heldTo: `${owner}.system` }, all), asking);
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
  if (known.schedule !== undefined) {
    const text = `${by.name} calls later with ${safeText(name)}, which starts by itself at its times. Put its work into a job, and start that one from both.`;
    throw new NotEnqueued("job.unknown", text);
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
  world: Pick<World, "report">,
  save: Pick<Save, "missing">,
  named: readonly ToLookUp[],
  { found, isJob }: { readonly found: readonly NamedRecord[]; readonly isJob: boolean },
): Promise<void> {
  if (await areHidden(world, save, named, found)) {
    throw isJob ? hiddenFromJob() : new Ended(failure("data.not_found"));
  }
}

export const hiddenFromJob = () => new HiddenFromJob("A record that this job gave to another one is not there.");

/** Whether one of them is. The report has the first. */
export async function areHidden(
  { report }: Pick<World, "report">,
  save: Pick<Save, "missing">,
  named: readonly ToLookUp[],
  found: readonly NamedRecord[] = [],
): Promise<boolean> {
  const known = new Set(found.map(keyOf));
  const others = named.filter(({ record }) => !known.has(keyOf(record)));
  const [first] = others.length === 0 ? [] : await save.missing(others.map(({ record }) => record));
  const hidden = first === undefined ? undefined : others[first];
  if (hidden !== undefined) {
    report({ action: hidden.by.name, error: new Error("data.not_found"), known: causeOfHidden(hidden) });
  }
  return hidden !== undefined;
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
