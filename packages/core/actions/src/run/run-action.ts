// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomInt, randomUUIDv7 } from "node:crypto";
import type { Asker, Principal } from "@unpublished/access";
import { type CatalogAction, type Checked, type Json, safeValue } from "@unpublished/contracts";
import type { Attempt, NamedRecord, PartAccess } from "@unpublished/data";
import { hashOf, plainForm } from "@unpublished/schema";
import {
  type ActionAnswer,
  type ActionFailure,
  cutFor,
  failure,
  failureOfDatabase,
  notAvailable,
  type OutputCheck,
} from "./answer.ts";
import { type Context, type ContextError, contextFor, Undeclared } from "./context.ts";
import type { RunnerOptions } from "./make-runner.ts";
import { Hidden, loadNamed, missingFrom, type Name, namesIn, readBy } from "./names.ts";

export interface ActionRequest {
  readonly workspaceId: string;
  readonly asker: Asker;
  readonly action: string;
  readonly input: unknown;
  readonly key?: string;
  readonly cause: "request" | "job" | "import" | "command";
}

interface World extends RunnerOptions {
  readonly byName: ReadonlyMap<string, CatalogAction>;
  readonly collections: readonly string[];
  readonly checkOutput: (action: CatalogAction, given: unknown) => OutputCheck;
}

/** What stays the same in each try. */
interface Call {
  readonly world: World;
  readonly request: ActionRequest;
  readonly action: CatalogAction;
  readonly values: Checked["values"];
  /** The records that the input names. */
  readonly names: readonly Name[];
  readonly makeId: () => string;
}

/** Ends the request, and undoes the transaction if there is one. `answer` is what the caller hears. */
class Ended extends Error {
  readonly answer: ActionFailure;

  constructor(answer: ActionFailure) {
    super(answer.code);
    this.answer = answer;
  }
}

const mostMs = 5_000;

export async function runAction(world: World, given: ActionRequest): Promise<ActionAnswer> {
  const request = { ...given }; // Nobody can change it while the action runs.
  const makeId = world.newIds?.(request.workspaceId) ?? (() => randomUUIDv7());
  const action = find(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  try {
    const { asking, values } = await checkedFor(world, request, action);
    const later = request.key === undefined ? notBuilt(action, values) : notAvailable("a request with a key");
    const names = namesIn(action, values);
    const missing = (records: readonly NamedRecord[]) => missingFrom(world.data, request.workspaceId, names, records);
    const refused = later ?? (await missing(readBy(names, action, asking))) ?? tooRisky(world, request, action, values);
    if (refused !== undefined) {
      return refused;
    }
    const tryOnce = tries({ world, request, action, values, names, makeId });
    const answer = world.data.attempt(request.workspaceId, tryOnce, AbortSignal.timeout(mostMs));
    return await answer.catch(async (error: unknown) => {
      if (error instanceof Hidden) {
        return (await missing(error.records)) ?? failure("data.not_found"); // `load` does not say which one it was.
      }
      throw error;
    });
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Refuses, but first says what is wrong with the request, like `runAction`. */
export async function dryRun(world: World, given: Omit<ActionRequest, "key">): Promise<ActionFailure> {
  const request = { ...given };
  const action = find(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  try {
    await checkedFor(world, request, action);
    return notAvailable("a dry run");
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Steps 2 and 3: the right, and then the input. */
async function checkedFor(world: World, request: ActionRequest, action: CatalogAction) {
  const asking = await world.data.at(request.workspaceId, (at) => world.principalsOf(at, request.asker));
  if (!mayAsk(world, asking, action)) {
    throw new Ended(failure("access.denied"));
  }
  const checked = world.actions.checkInput(action.name, request.input);
  if (!checked.ok) {
    const fields = checked.code === "input.invalid" ? checked.faults.flatMap(({ field }) => field ?? []) : [];
    throw new Ended(failure("input.invalid", { fields: [...new Set(fields)] }));
  }
  return { asking, values: checked.values };
}

/** Deleting and restoring do not exist yet (rule 49), nor does the workspace that global collections stand in. */
function find({ byName }: World, name: string): CatalogAction | undefined {
  const action = byName.get(name);
  const isOfLater = action?.source === "collection" && action.deletes.length + action.restores.length > 0;
  return isOfLater || action?.systemWorkspaceOnly ? undefined : action;
}

const mayAsk = ({ access }: World, asking: readonly Principal[], { name }: CatalogAction): boolean =>
  !access.ruleOf(asking, name).never;

/** Without these, code would run for a record that the caller may not see, or tell what they may not know. */
function notBuilt(action: CatalogAction, values: Checked["values"]): ActionFailure | undefined {
  if (action.target !== undefined) {
    return notAvailable("an action on a record"); // Nothing tests the conditions of its right on that record yet.
  }
  const file = Object.entries(action.input).find(
    ([name, { type }]) => type === "file" && (values[name] ?? null) !== null,
  );
  if (file !== undefined) {
    return notAvailable(`a file, in the field ${file[0]}`);
  }
  return action.runsAs !== undefined && Object.keys(action.output).length > 0
    ? notAvailable("an action with a role of its own that has an output")
    : undefined;
}

/** Step 7, with rule 44. */
function tooRisky(
  world: World,
  { asker, cause }: ActionRequest,
  { name }: CatalogAction,
  values: Checked["values"],
): ActionFailure | undefined {
  if (asker.kind === "agent") {
    return notApproved("An agent cannot change anything yet. Its person can do it.");
  }
  const risk = world.actions.riskOf(name, values);
  if (!risk.ok || risk.failed) {
    world.report({ action: name, error: new Error("The function for the risk gave no level, so nobody may do this.") });
  }
  if (!risk.ok || risk.level === "forbidden") {
    return failure("action.forbidden");
  }
  return cause === "command" && risk.level === "risky"
    ? notApproved("This is too risky for the command line. Do it in the app.")
    : undefined;
}

const notApproved = (message: string): ActionFailure => ({ ok: false, code: "approval.not_available", message });

/**
 * The function for each try. Time and IDs are the same in all of them (rule 27), and so is the input: each gets a copy of
 * its own, because code may change it.
 */
function tries({ makeId, names, ...call }: Call): (attempt: Attempt) => Promise<ActionAnswer> {
  const { world, request, action } = call;
  const { asker, cause } = request;
  const [id, now] = [makeId(), (world.now?.() ?? new Date()).toISOString()];
  const ids: string[] = [];
  const caller = `${asker.kind}:${hashOf(plainForm(asker as unknown as Json)).replace("sha256:", "")}`;
  const member = "member" in asker ? { member: asker.member } : {};
  return async (attempt) => {
    let next = 0;
    const newId = (): string => {
      const own = ids[next] ?? makeId();
      ids[next] = own;
      next += 1;
      return own;
    };
    const asking = await world.principalsOf(attempt.at, asker);
    if (!mayAsk(world, asking, action)) {
      throw new Ended(failure("access.denied"));
    }
    const save = attempt.begin({ id, now, newId, action: action.name, cause, caller, ...member });
    await loadNamed(save, readBy(names, action, asking));
    const bearers: readonly Principal[] =
      action.runsAs === undefined ? asking : [{ kind: "system", roles: [action.runsAs] }];
    const asked = action.source === "code" ? {} : ({ asked: true } as const);
    const part = save.part({ name: action.name, by: asker, ...asked }, bearers);
    const checked = await perform({ ...call, values: structuredClone(call.values) }, part, { bearers, now, newId });
    const output = outputOf(world, action, checked);
    if (!part.repeated) {
      await save.end([]);
    }
    return { ok: true, ...cutFor(action, output, save.changed(asking)), repeated: part.repeated };
  };
}

interface Run {
  readonly bearers: readonly Principal[];
  readonly now: string;
  readonly newId: () => string;
}

/** Step 10. Only a new record gets here from the model: everything else names one. */
async function perform(
  { world, request, action, values }: Omit<Call, "makeId" | "names">,
  part: PartAccess,
  run: Run,
): Promise<OutputCheck> {
  const { bearers, ...times } = run;
  const { settings } = world.contextOf(action.owner, { workspaceId: request.workspaceId, bearers, data: part.data });
  const late = (error: Error) => world.report({ action: action.name, error });
  const { collections } = world;
  const { ctx, end } = contextFor({ action, data: part.data, collections, settings, ...times, late });
  const code = world.run.get(action.name);
  const { ran, first, running } = await untilItEnds(
    () => (action.source === "code" ? code?.(ctx, values as never) : ctx.data(action.creates[0] ?? "").create(values)),
    end,
  );
  if (first !== undefined) {
    throw failureOfContext(world, action, first);
  }
  if ("error" in ran) {
    throw new Ended(failed(world, action, ran.error));
  }
  if (running.length > 0) {
    const text = `${action.name} ended while a call of ctx still ran: ${running.join(", ")}. Write await before each call.`;
    throw new Ended(failed(world, action, new Error(text)));
  }
  try {
    return world.checkOutput(action, ran.value);
  } catch (error) {
    throw new Ended(failed(world, action, error)); // An output that is a proxy can throw.
  }
}

type Ran = { readonly value: unknown } | { readonly error: unknown };

/** Nothing stands between the end of the code and that of its `ctx`: a call that still ran could end in between. */
async function untilItEnds(
  work: () => unknown,
  end: Context["end"],
): Promise<{ ran: Ran } & ReturnType<Context["end"]>> {
  try {
    const value = await work();
    return { ...end(), ran: { value } };
  } catch (error) {
    return { ...end(), ran: { error } };
  }
}

/** What ends the try. An error of the database goes to `data` as it is, because it may lead to another try. */
function failureOfContext(world: World, action: CatalogAction, { error, failure: told }: ContextError): unknown {
  if (told !== undefined) {
    if (action.runsAs !== undefined) {
      world.report({ action: action.name, error }); // The caller hears only a part of it.
    }
    return new Ended(told);
  }
  return error instanceof Undeclared ? new Ended(failed(world, action, error, "action.undeclared")) : error;
}

function outputOf(world: World, action: CatalogAction, checked: OutputCheck): Readonly<Record<string, unknown>> {
  if (!checked.ok) {
    throw new Ended(failed(world, action, new Error(checked.wrong.join("\n"))));
  }
  if (checked.extra.length > 0) {
    const names = checked.extra.map(safeValue).join(", ");
    world.report({ action: action.name, error: new Error(`These are no fields of the output: ${names}.`) });
  }
  return checked.values;
}

/** The caller gets a number and no text, and the report has both (rule 34). */
function failed(
  { report }: World,
  { name }: CatalogAction,
  error: unknown,
  code: "action.failed" | "action.undeclared" = "action.failed",
): ActionFailure {
  const number = String(randomInt(10 ** 11, 10 ** 12));
  report({ action: name, number, error });
  return failure(code, code === "action.failed" ? { number } : { action: name, number });
}

/** Something around the action failed. The report has the code of the database. */
function outside(world: World, action: CatalogAction, error: unknown): ActionFailure {
  const known = failureOfDatabase(error);
  if (known === undefined) {
    return failed(world, action, error);
  }
  world.report({ action: action.name, error });
  return known;
}
