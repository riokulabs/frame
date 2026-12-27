// What the caller hears of an action (RFC 23 rules 29, 34, 42 and 43).
import type { Principal } from "@unpublished/access";
import {
  type ActionFailure,
  type CatalogAction,
  type CatalogField,
  fixOf,
  type ReadAccess,
} from "@unpublished/contracts";
import { type Change, type ChangePart, DataError, type Save } from "@unpublished/data";
import { splitName } from "../catalog/catalog.ts";
import { inputChecker } from "../input/input.ts";
import { isPlain } from "../plain-object.ts";
import { withAmounts } from "./amounts.ts";

export type { ActionAnswer, ActionFailure } from "@unpublished/contracts";

type Output = Readonly<Record<string, unknown>>;

const messages = {
  "action.unknown": "There is no such action.",
  "access.denied": "You may not do this.",
  "access.person_only": "Only a person can do this, and has to ask for it in person.",
  "access.own_roles": "You cannot give a role to yourself, or take one from yourself.",
  "access.not_held": "You can only hand out and take away what you have yourself.",
  "access.last_owner": "The last owner cannot lose this role.",
  "auth.missing_scope": "This token may only read.",
  "auth.step_up_required": "This needs a fresh proof of who you are.",
  "request.invalid": "A repeat key is a text of 1 to 190 characters.",
  "request.in_progress": "The first request with this repeat key is still running.",
  "request.key_reused": "This repeat key belongs to a request that sent something else.",
  "request.replay_unavailable":
    "This was done with the first request, and its answer cannot be shown again. A secret in it can be replaced.",
  "input.invalid": "The input does not fit the action.",
  "data.not_found": "There is no such record, or you may not see it.",
  "data.version_required": "This replaces a value, so it needs the version that you have seen.",
  "action.forbidden": "Nobody may do this.",
  "action.failed": "The action failed, and nothing was saved. Tell the operator the number.",
  "action.undeclared":
    "The action did something that its definition does not name. Nothing was saved. Tell the operator the number.",
  "action.too_deep":
    "The action called others more than 8 levels deep. Nothing was saved. Tell the operator the number.",
  "action.hook_failed": "A hook of this action failed, so nothing was saved. Tell the operator the number.",
  "action.too_slow": "The action took longer than 5 seconds. Nothing was saved.",
  "workspace.unavailable": "The workspace cannot be reached. Nothing was saved. Try again later.",
  "system.busy": "Too much is going on at once. Nothing was saved. Try again.",
  "system.outcome_unknown": "Nobody knows whether this was saved. Look before you try again.",
};

/** Every failure of an action is made here, so each has its `fix` (rule 55). */
export function refused(code: string, message: string, more: Partial<ActionFailure> = {}): ActionFailure {
  const fix = fixOf(code);
  return { ok: false, code, message, ...(fix === undefined ? {} : { fix }), ...more };
}

export const failure = (code: keyof typeof messages, more?: Partial<ActionFailure>): ActionFailure =>
  refused(code, messages[code], more);

/** For what a later part of the framework will do. Leaving it out without a word would do something else than was asked. */
export const notAvailable = (what: string): ActionFailure =>
  refused("action.not_available", `The framework cannot do this yet: ${what}.`);

const ofDatabase = {
  "database.unavailable": "workspace.unavailable",
  "database.busy": "system.busy",
  "database.conflict": "system.busy",
  "database.outcome_unknown": "system.outcome_unknown",
  "database.too_slow": "action.too_slow",
} as const;

/** For an error of the database itself. Undefined for any other. */
export function failureOfDatabase(error: unknown): ActionFailure | undefined {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" && Object.hasOwn(ofDatabase, code)
    ? failure(ofDatabase[code as keyof typeof ofDatabase])
    : undefined;
}

/**
 * With `runsAs` the code may know more than the caller, who then gets only the code and the name of the action. Code can
 * change any record, so only an action of the model says which version its target has now (RFC 24 rule 13).
 */
export function failureOfData(
  { code, message, fields, current }: DataError,
  { name, runsAs, source }: CatalogAction,
): ActionFailure {
  if (runsAs !== undefined) {
    return refused(code, "A part of the action was refused.", { action: name });
  }
  const isOfTarget = code === "data.version_conflict" && source !== "code";
  return refused(code, message, {
    ...(fields.length === 0 ? {} : { fields }),
    ...(isOfTarget && current !== undefined ? { current } : {}),
  });
}

export type OutputCheck =
  | { readonly ok: true; readonly values: Output /** Names of no field of the output. */; readonly extra: string[] }
  | { readonly ok: false; readonly wrong: string[] };

/** Checks an output like an input, so both have the same forms. No text holds a value. */
export function outputChecker(
  catalog: readonly CatalogAction[],
): (action: CatalogAction, given: unknown) => OutputCheck {
  const check = inputChecker(catalog.map(({ target: _, ...action }) => ({ ...action, ...asInput(action.output) })));
  return ({ name, output }, given = {}) => {
    const values = withAmounts(output, given);
    if (!isPlain(values)) {
      return { ok: false, wrong: ["The output is no plain object."] };
    }
    const named = Object.keys(output).map((field) => [field, Object.getOwnPropertyDescriptor(values, field)?.value]);
    const checked = check(name, Object.fromEntries(named));
    if (checked.ok) {
      return {
        ok: true,
        values: checked.values,
        extra: Object.keys(values).filter((key) => !Object.hasOwn(output, key)),
      };
    }
    const faults = checked.code === "input.invalid" ? checked.faults : [];
    return { ok: false, wrong: faults.map(({ field = "", message }) => `The output field ${field}: ${message}`) };
  };
}

/** Two types stand only in an output. */
const asInput = (output: CatalogAction["output"]) => ({
  takesVersion: false,
  input: Object.fromEntries(
    Object.entries(output).map(([name, field]): [string, CatalogField] => {
      const type = field.type === "state" ? "text" : field.type === "number" ? "integer" : field.type;
      return [name, type === field.type ? field : { ...field, type, settings: {} }];
    }),
  ),
});

/** What can be seen with the rights of the caller, inside the transaction of the action. */
export interface Sight {
  readonly changes: readonly Change[];
  readonly read: ReadAccess;
  /** The output was cut when it was saved, and is shown again. A state in it may be a former one by now. */
  readonly isSaved?: boolean;
  /** The record that the action itself deleted. Whoever saw its ID in the first answer sees it again, and nobody can read it. */
  readonly deleted?: unknown;
}

/** The target, if the action deleted it. */
export const deletedTarget = (
  { target }: CatalogAction,
  given: Output,
  { changes }: Pick<Sight, "changes">,
): unknown =>
  target !== undefined && changes.some(({ kind, id }) => kind === "delete" && id === given[target])
    ? given[target]
    : undefined;

export const sightOf = (save: Save, part: ChangePart, readers: readonly Principal[]): Sight => ({
  changes: save.changed(readers),
  read: (name) => save.part(part, readers).data(name),
});

interface Told {
  readonly given: Output;
  readonly output: Output;
}

/** Where a record is, if the definition names a collection and the code gave an ID. */
type Place = { readonly collection: unknown; readonly id: unknown };

/**
 * Rule 43. A record that the caller may not read leaves nothing here if the action is about it, and otherwise its ID and
 * its state stay out. The other values of an action from code are what its author chose to tell.
 */
export async function cutFor(action: CatalogAction, { given, output }: Told, sight: Sight) {
  const subject = subjectOf(action, given, output);
  if (subject !== undefined && !(await isShown(sight, subject))) {
    return { output: {}, hidden: true };
  }
  const shown: [string, unknown][] = [];
  for (const [name, value] of Object.entries(output)) {
    const { type, settings } = action.output[name] ?? {};
    // Only the ID of a token names no collection. It is no record, and the action has just made it.
    const stays =
      (type === "id" && settings?.collection !== undefined) || type === "file"
        ? value === null || (await isShown(sight, { collection: settings?.collection, id: value }))
        : type !== "state" ||
          (await isStateOf(action, { given, output }, sight, { name: String(settings?.field), value }));
    if (stays) {
      shown.push([name, value]);
    }
  }
  return { output: Object.fromEntries(shown), hidden: shown.length < Object.keys(output).length };
}

/** The target, or the record that an action of the model creates. */
function subjectOf({ target, source, input, output: fields }: CatalogAction, given: Output, output: Output) {
  const [field, value] = target === undefined ? [fields.id, output.id] : [input[target], given[target]];
  return target === undefined && source === "code" ? undefined : { collection: field?.settings.collection, id: value };
}

/** A file has no collection to read it from, so only one that the action itself changed is shown. */
async function isShown({ changes, read, deleted }: Sight, { collection, id }: Place): Promise<boolean> {
  return (
    (deleted !== undefined && id === deleted) ||
    changes.some((change) => change.id === id) ||
    (await readFor(read, { collection, id }, [])) !== undefined
  );
}

/**
 * Whether `value` is the state of the one record of its collection that the action names, and the caller may read it
 * there. Of several records, nobody knows which one it is of.
 */
async function isStateOf(
  { target, input, output: fields }: CatalogAction,
  { given, output }: Told,
  { changes, read, isSaved = false }: Sight,
  { name, value }: { readonly name: string; readonly value: unknown },
): Promise<boolean> {
  const { collection, own } = splitName(name);
  const isThere = (field?: CatalogField) => field?.type === "id" && field.settings.collection === collection;
  const named = Object.keys(fields).filter((field) => isThere(fields[field]));
  const ids = new Set<unknown>(named.map((field) => output[field] ?? undefined));
  if (target !== undefined && isThere(input[target])) {
    ids.add(given[target]);
  }
  ids.delete(undefined);
  const [id] = ids;
  if (ids.size !== 1) {
    return false;
  }
  const last = changes.findLast((change) => change.id === id && Object.hasOwn(change.after ?? {}, own));
  const record = last?.after ?? (await readFor(read, { collection, id }, [own]));
  return record !== undefined && (isSaved || record[own] === value);
}

/** Undefined if the caller may not read it. An error of the database goes on, because it may lead to another try. */
async function readFor(read: ReadAccess, { collection, id }: Place, select: readonly string[]) {
  if (typeof id !== "string" || typeof collection !== "string") {
    return undefined;
  }
  try {
    return await read(collection).get(id, { select });
  } catch (error) {
    if (error instanceof DataError && ["data.not_found", "access.field_denied"].includes(error.code)) {
      return undefined;
    }
    throw error;
  }
}
