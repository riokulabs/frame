// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomInt, randomUUIDv7 } from "node:crypto";
import type { Asker, Principal } from "@unpublished/access";
import { type CatalogAction, type Checked, type Json, safeValue } from "@unpublished/contracts";
import type { Attempt, PartAccess } from "@unpublished/data";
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
import { contextFor } from "./context.ts";
import type { RunnerOptions } from "./make-runner.ts";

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
  readonly checkOutput: (action: CatalogAction, given: unknown) => OutputCheck;
}

/** What stays the same in each try. */
interface Call {
  readonly world: World;
  readonly request: ActionRequest;
  readonly action: CatalogAction;
  readonly values: Checked["values"];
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
    const values = await valuesFor(world, request, action);
    const later = request.key === undefined ? notBuilt(action, values) : notAvailable("a request with a key");
    const refused = later ?? tooRisky(world, request, action, values);
    if (refused !== undefined) {
      return refused;
    }
    const tryOnce = tries({ world, request, action, values, makeId });
    return await world.data.attempt(request.workspaceId, tryOnce, AbortSignal.timeout(mostMs));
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
    await valuesFor(world, request, action);
    return notAvailable("a dry run");
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Steps 2 and 3: the right, and then the input. */
async function valuesFor(world: World, request: ActionRequest, action: CatalogAction): Promise<Checked["values"]> {
  const asking = await world.data.at(request.workspaceId, (at) => world.principalsOf(at, request.asker));
  if (!mayAsk(world, asking, action)) {
    throw new Ended(failure("access.denied"));
  }
  const checked = world.actions.checkInput(action.name, request.input);
  if (!checked.ok) {
    const fields = checked.code === "input.invalid" ? checked.faults.flatMap(({ field }) => field ?? []) : [];
    throw new Ended(failure("input.invalid", { fields: [...new Set(fields)] }));
  }
  return checked.values;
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
  const named = Object.entries(action.input).find(
    ([field, { type }]) => (type === "id" || type === "file") && (values[field] ?? null) !== null,
  );
  if (named !== undefined) {
    return notAvailable(`an input that names a record, in the field ${named[0]}`);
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
function tries({ makeId, ...call }: Call): (attempt: Attempt) => Promise<ActionAnswer> {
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
  { world, request, action, values }: Omit<Call, "makeId">,
  part: PartAccess,
  run: Run,
): Promise<OutputCheck> {
  const { bearers, ...times } = run;
  const { workspaceId } = request;
  const { settings } = world.contextOf(action.owner, { workspaceId, bearers, data: part.data });
  const { ctx, failureOf, isOfDatabase } = contextFor({ action, data: part.data, settings, ...times });
  const code = world.run.get(action.name);
  try {
    const given =
      action.source === "code"
        ? await code?.(ctx, values as never)
        : await ctx.data[action.creates[0] ?? ""]?.create(values);
    // In here, because an output that is a proxy can throw as well.
    return world.checkOutput(action, given);
  } catch (error) {
    if (isOfDatabase(error)) {
      throw error;
    }
    throw new Ended(failureOf(error) ?? failed(world, action, error));
  }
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
function failed({ report }: World, { name }: CatalogAction, error: unknown): ActionFailure {
  const number = String(randomInt(10 ** 11, 10 ** 12));
  report({ action: name, number, error });
  return failure("action.failed", { number });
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
