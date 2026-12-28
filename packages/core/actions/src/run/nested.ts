// An action that the code of another one calls, in the same transaction (RFC 23 rules 5, 14, 29 and 32).
import type { CatalogAction, Refusal } from "@unpublished/contracts";
import type { NamedRecord, Save } from "@unpublished/data";
import { withAmounts } from "./amounts.ts";
import { type ActionFailure, cutFor, failure, failureOfDatabase, refused, sightOf } from "./answer.ts";
import { CallFailed } from "./context.ts";
import { type Before, runBefore } from "./hooks.ts";
import { bearersOf, fromTrash, Hidden, loadNamed, type Name, namesIn, readBy, withTarget } from "./names.ts";
import {
  type ActionRequest,
  type Caller,
  Ended,
  failed,
  inputFor,
  outputOf,
  perform,
  type Run,
  type World,
} from "./perform.ts";
import { endIf, find, mayAsk, notBuilt, refusedIn, tooRisky } from "./steps.ts";

const deepest = 8;

/** What all actions of one try have in common. */
export interface Shared extends Pick<Run, "now" | "newId" | "later" | "emit"> {
  readonly world: World;
  readonly request: ActionRequest;
  readonly save: Save;
  readonly once: NonNullable<Before["once"]>;
  readonly watch: Before["watch"];
}

/** What it returns gives the output, as far as the code that called may know it. */
export function callerIn(shared: Shared): Run["call"] {
  const call: Run["call"] = async (from, name, input) => {
    try {
      return await called({ ...shared, call }, from, name, input);
    } catch (error) {
      if (error instanceof Ended) {
        throw new CallFailed(named(error.answer, name));
      }
      // Both are about the whole request: the first may lead to another try, and the second is the end of the time.
      if (failureOfDatabase(error) !== undefined || from.signal.aborted) {
        throw error;
      }
      throw new CallFailed(failed(shared.world, { name }, error));
    }
  };
  return call;
}

/** Whoever asked sent nothing to this action, and its target is not theirs. So they hear which action it was. */
function named({ current: _, ...answer }: ActionFailure, name: string): ActionFailure {
  return answer.code === "action.failed" ? answer : { ...answer, action: answer.action ?? name };
}

async function called(
  { world, request, save, once, watch, ...run }: Shared & Pick<Run, "call">,
  from: Caller,
  name: string,
  input: unknown,
): ReturnType<Run["call"]> {
  const { action, values, seen } = await ready(
    { world, request, save, once, watch, now: run.now },
    from,
    name,
    input,
  ).catch((error: unknown) => {
    throw error instanceof Ended && from.action.runsAs !== undefined ? partOf(world, name, error) : error;
  });
  const bearers = bearersOf(action, from.bearers);
  const about = { name, by: request.asker };
  const ran = await perform(
    { world, request, action, values: inputFor(action, values), seen },
    save.part(about, bearers),
    { ...run, bearers, signal: from.signal, level: from.level + 1 },
  );
  const told = { given: values, output: outputOf(world, action, ran) };
  return (await cutFor(action, told, sightOf(save, about, from.bearers))).output;
}

/** The code that called has a role, so it knows more than whoever asked. The report has what they do not hear (rule 29). */
function partOf({ report }: World, action: string, error: Ended): Ended {
  const { code, message, fields = [], request } = error.answer;
  // One tells nothing but a number, and is in the report already. The other was written for whoever asked (rule 23).
  if (request !== undefined || code === "action.refused") {
    return error;
  }
  report({ action, error: new Error([`${code}: ${message}`, ...fields].join(" ")) });
  return new Ended(refused(code, "A part of the action was refused."));
}

/** Steps 1 to 9. */
async function ready(
  { world, request, save, once, watch, now }: Omit<Shared, "newId" | "later" | "emit">,
  from: Caller,
  name: string,
  input: unknown,
) {
  const entry = find(world, name);
  if (entry === undefined) {
    throw new Ended(failure("action.unknown"));
  }
  // Without a role of its own, it has that of the action that called. How much a failure tells depends on it as well.
  const runsAs = entry.runsAs ?? from.action.runsAs;
  const action: CatalogAction = runsAs === undefined ? entry : { ...entry, runsAs };
  if (from.level === deepest) {
    const text = `${from.action.name} calls ${name} on level ${deepest + 1}. There are ${deepest} at most.`;
    throw new Ended(failed(world, action, new Error(text), "action.too_deep"));
  }
  if (!mayAsk(world, from.bearers, action)) {
    throw new Ended(failure("access.denied"));
  }
  const checked = world.actions.checkInput(name, withAmounts(entry.input, input));
  if (!checked.ok) {
    throw new Ended(failed(world, action, wrongInput(from.action.name, name, checked))); // The code sent it (rule 34).
  }
  const asking = from.bearers;
  endIf(
    notBuilt(action, checked.values) ?? (await notThere(save, asking, action, namesIn(action, checked.values), now)),
  );
  const { values } = await runBefore(
    {
      ...{ world, request, action, asking, now, once, watch, signal: from.signal },
      readAs: (bearers) => (collection) => save.part({ name, by: request.asker }, bearers).data(collection),
      isMissing: (records) => isHidden(save, records), // It locks them as well, so nothing is left for step 9.
    },
    checked,
  );
  endIf(notBuilt(action, values) ?? tooRisky(world, request, action, values));
  return { action, values, seen: checked.seen };
}

/**
 * Steps 5 and 9 at once: only the transaction sees what this request made so far. It locks the records, and tests the
 * right to the action on its target.
 */
async function notThere(
  save: Save,
  bearers: Caller["bearers"],
  action: CatalogAction,
  names: readonly Name[],
  now: string,
): Promise<ActionFailure | undefined> {
  const records = withTarget(fromTrash(readBy(names, action, bearers), names, action, now), names, action, bearers);
  return (await isHidden(save, records))
    ? failure("data.not_found", { fields: await hiddenIn(save, names, records) })
    : undefined;
}

const isHidden = (save: Save, records: readonly NamedRecord[]): Promise<boolean> =>
  loadNamed(save, records).then(
    () => false,
    (error: unknown) => error instanceof Hidden || refusedIn(error),
  );

/** `load` does not say which one it was. */
async function hiddenIn(save: Save, names: readonly Name[], records: readonly NamedRecord[]): Promise<string[]> {
  const fields = new Set<string>();
  for (const [index, { field }] of names.entries()) {
    if (await isHidden(save, records.slice(index, index + 1))) {
      fields.add(field);
    }
  }
  return [...fields];
}

function wrongInput(caller: string, name: string, refusal: Refusal): Error {
  const faults = refusal.code === "input.invalid" ? refusal.faults : [];
  const list = faults.map(({ field, message }) => (field === undefined ? message : `${field}: ${message}`));
  return new Error(`${caller} calls ${name} with a wrong input. ${list.join(" ")}`);
}
