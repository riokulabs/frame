// Tries each action once with an input that fits (RFC 33 rules 21, 24 and 25).
import type { ActionAnswer, CatalogAction } from "@unpublished/contracts";
import type { TestClient, TestWorkspace } from "../app/app.ts";
import { isObject } from "../promises/promises.ts";
import type { TestReport } from "../run-report/run-report.ts";
import { NoInput, recordsOf, type Side } from "./records.ts";
import type { Sample } from "./samples.ts";

/** An action that counts as tried, with all that is needed to ask the same again. */
export interface Tried {
  readonly action: CatalogAction;
  readonly workspace: TestWorkspace;
  readonly input: unknown;
  /** Absent: `system`. */
  readonly as?: TestClient;
}
export interface Trying {
  /** A new one for each input. */
  workspace(): Promise<TestWorkspace>;
  readonly samples: ReadonlyMap<string, Sample>;
  readonly side?: Side;
  /** For a sample, and for an answer. */
  readonly limitMs?: number;
}
type Request = Omit<Tried, "action">;
/** An input, and who has to ask with it. Or why there is none. */
export type Given = Omit<Request, "workspace"> | { readonly why: string };
type Outcome = { readonly answer: ActionAnswer; readonly request: Request } | { readonly why: string };

export const late = Symbol("late");

/** One after another, in the order of the catalog. */
export async function tryActions(
  catalog: readonly CatalogAction[],
  { workspace, samples, side, limitMs = 10_000 }: Trying,
): Promise<{ readonly tried: readonly Tried[]; readonly untested: TestReport["untested"] }> {
  const tried: Tried[] = [];
  const untested: TestReport["untested"][number][] = [];

  async function ask(action: CatalogAction, request: Request): Promise<Outcome> {
    const client = request.as ?? request.workspace.system;
    const answer = await within(limitMs, client.tryRun(action.name, request.input));
    return answer === late ? { why: "no answer" } : { answer, request };
  }

  async function withMade(action: CatalogAction, needed?: "needed"): Promise<Outcome> {
    const place = await workspace();
    try {
      const input = await within(limitMs, recordsOf(catalog, place, side).inputFor(action, needed));
      return input === late ? { why: "no input: no answer" } : await ask(action, { workspace: place, input });
    } catch (error) {
      if (error instanceof NoInput) {
        return { why: error.why };
      }
      throw error;
    }
  }

  async function withSample(action: CatalogAction, sample: Sample): Promise<Outcome> {
    const place = await workspace();
    const given = await givenBy(sample, place, limitMs);
    return "why" in given ? given : ask(action, { workspace: place, ...given });
  }

  for (const action of catalog) {
    const sample = samples.get(action.name);
    let outcome = sample === undefined ? await withMade(action) : await withSample(action, sample);
    if (sample === undefined && isRefused(action, outcome) && !isEmptyUpdate(action)) {
      outcome = await withMade(action, "needed");
    }
    if ("why" in outcome) {
      untested.push({ owner: action.owner, name: action.name, why: outcome.why });
    } else if (counts(action, outcome.answer)) {
      tried.push({ action, ...outcome.request });
    } else if (!outcome.answer.ok && outcome.answer.code !== "action.unknown") {
      untested.push({ owner: action.owner, name: action.name, why: outcome.answer.code });
    }
  }
  return { tried, untested };
}

/** It succeeded, or nobody may do it, and it said so. */
export const counts = ({ risk }: CatalogAction, answer: ActionAnswer) =>
  answer.ok || (risk === "forbidden" && answer.code === "action.forbidden");

/** Whether another input may help. */
const isRefused = (action: CatalogAction, outcome: Outcome) =>
  "why" in outcome
    ? outcome.why !== "no answer"
    : !(counts(action, outcome.answer) || (!outcome.answer.ok && outcome.answer.code === "action.unknown"));

/** With only what is required, it would succeed and change nothing. So its first refusal is what is told. */
export function isEmptyUpdate({ source, target, input }: CatalogAction): boolean {
  const values = Object.entries(input).filter(([name]) => name !== target);
  return (
    source === "collection" && target !== undefined && values.length > 0 && values.every(([, one]) => !one.required)
  );
}

/** Its error has data of the app in it, so only the code is told. */
export async function givenBy(sample: Sample, workspace: TestWorkspace, limitMs: number): Promise<Given> {
  let given: unknown;
  try {
    given = await within(limitMs, Promise.resolve(sample(workspace)));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "an error";
    return { why: `its sample failed with ${code}` };
  }
  if (given === late) {
    return { why: "its sample does not end" };
  }
  if (!isObject(given) || given["input"] === undefined) {
    return { why: "its sample gives no input" };
  }
  const { input, as } = given;
  if (as === undefined) {
    return { input };
  }
  return isClient(as) ? { input, as } : { why: 'its sample gives an "as" that is no client' };
}

const isClient = (value: unknown): value is TestClient => isObject(value) && typeof value["tryRun"] === "function";

/** What still runs then is left alone: nothing can stop it from here. */
export async function within<T>(limitMs: number, work: Promise<T>): Promise<T | typeof late> {
  const limit = Promise.withResolvers<typeof late>();
  const timer = setTimeout(() => limit.resolve(late), limitMs);
  try {
    return await Promise.race([work, limit.promise]);
  } finally {
    clearTimeout(timer);
  }
}
