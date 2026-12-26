// The jobs that the code of an action enqueues with `ctx.later`. They are saved with the action, or not at all.
import type { Asker } from "@unpublished/access";
import {
  type ActionContext,
  type Actions,
  type CatalogField,
  type Json,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import type { NewJob } from "@unpublished/data";
import { inputChecker } from "../input/input.ts";
import { withAmounts } from "./amounts.ts";

/** What the runner has to know of each job, by its name. */
export type JobInputs = ReadonlyMap<string, { readonly input: Readonly<Record<string, CatalogField>> }>;

/** Only for what code gives. */
export function jobInputChecker(jobs: JobInputs): Actions["checkInput"] {
  const check = inputChecker(
    [...jobs].map(([name, { input }]) => ({ name, input, source: "code", takesVersion: false })),
  );
  return (name, given) => check(name, withAmounts(jobs.get(name)?.input ?? {}, given));
}

const mostJobs = 100;
const mostBytes = 16_384;
const mostSeconds = 31_622_400; // 366 days

export interface Enqueued {
  /** For the action itself and for each one that it calls. */
  readonly later: ActionContext["later"];
  readonly jobs: readonly NewJob[];
}

/** For one try. The next one begins with an empty list, so a job is never there twice. */
export function enqueuedBy(checkInput: Actions["checkInput"], asker: Asker, request: string): Enqueued {
  const jobs: NewJob[] = [];
  return {
    jobs,
    later(name, given, options) {
      const job = safeValue(name);
      // The row would have to say which secret of the token began this, so that the job ends with it.
      if ("token" in asker) {
        throw new Error("The framework cannot do this yet: ctx.later in a request with a token.");
      }
      const { after = 0 } = options ?? {};
      if (!Number.isInteger(after) || after < 0 || after > mostSeconds) {
        throw new TypeError(`The job ${job} needs a whole number of seconds from 0 to ${mostSeconds} as "after".`);
      }
      const checked = checkInput(name, given);
      if (!checked.ok) {
        const faults = checked.code === "input.invalid" ? checked.faults : [];
        const texts = faults.map(({ field, message }) => (field === undefined ? message : `${field}: ${message}`));
        throw new TypeError(`The job ${job} gets a wrong input. ${texts.join(" ")}`);
      }
      const input = JSON.stringify(checked.values);
      if (Buffer.byteLength(input) > mostBytes) {
        throw new RangeError(`The input of the job ${job} has more than ${mostBytes} bytes as JSON. Give it an ID.`);
      }
      if (jobs.length === mostJobs) {
        throw new RangeError(`One action enqueues ${mostJobs} jobs at most, together with the actions that it calls.`);
      }
      jobs.push({ name: safeText(name), input: JSON.parse(input) as Json, after, asker, request });
    },
  };
}
