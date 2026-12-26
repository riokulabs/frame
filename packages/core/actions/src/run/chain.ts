// Stops jobs that start each other for ever. Each job that another one started knows how often each name was there on the way
// to it, its own included.
import { type CatalogAction, safeText } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { isPlain } from "../plain-object.ts";

/** By the name of a job. */
export type Chain = Readonly<Record<string, number>>;
const mostOfOneName = 32;
const code = "job.too_many";

/** `kept` stands in the row of the job. A request started it, or an older release wrote it: then the chain begins with it. */
export function chainOf(name: string, kept: unknown): Chain {
  const isRight =
    isPlain(kept) && Object.hasOwn(kept, name) && Object.values(kept).every((one) => Number.isSafeInteger(one));
  return isRight ? (kept as Chain) : Object.fromEntries([[name, 1]]);
}

/** That of the job which the last one of this chain starts. Nothing if it was there too often. */
export function chainWith(chain: Chain, name: string): Chain | undefined {
  const all = new Map(Object.entries(chain));
  const before = all.get(name) ?? 0;
  return before < mostOfOneName ? Object.fromEntries(all.set(name, before + 1)) : undefined;
}

interface Reporting {
  readonly report: (entry: {
    readonly action: string;
    readonly error: DataError;
    readonly known: { readonly what: string; readonly fix: string; readonly job?: string };
  }) => void;
}
const forEver = "Work that goes on for ever is no job that starts itself.";

/** The job ends with it, also if its code catches this: `ctx` keeps its first error. */
export function refuseChain({ report }: Reporting, action: string, chain: Chain, name: string): never {
  const times = Object.entries(chain).map(([one, count]) => `${safeText(one)} ${count} times`);
  const error = new DataError(code, `The job ${safeText(name)} was started too often in one chain.`);
  const what = `wanted to start the job ${safeText(name)} once more, in a chain that has had ${times.join(", ")}. Nothing of this change was saved`;
  const fix = `look which action starts it again while the job runs. ${forEver}`;
  report({ action, error, known: { what, job: name, fix } });
  throw error;
}

/** All jobs that followed from one request are too many. `data` knows it only at the end. */
export function reportTooMany({ report }: Reporting, { name }: CatalogAction, error: unknown): error is DataError {
  const isTooMany = error instanceof DataError && error.code === code;
  if (isTooMany) {
    const what =
      "wanted to start more jobs than may follow from one request, which are 100,000. Nothing of this change was saved";
    report({ action: name, error, known: { what, fix: `look which jobs start others. ${forEver}` } });
  }
  return isTooMany;
}
