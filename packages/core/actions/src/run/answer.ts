// What the caller hears of an action (RFC 23 rules 29, 34, 42 and 43).
import type { CatalogAction, CatalogField } from "@unpublished/contracts";
import type { Change, DataError } from "@unpublished/data";
import { inputChecker } from "../input/input.ts";
import { isPlain } from "../plain-object.ts";

export interface ActionFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  /** Of the caller's own input. */
  readonly fields?: readonly string[];
  readonly hook?: string;
  readonly action?: string;
  /** The report has the same one. */
  readonly number?: string;
}
type Output = Readonly<Record<string, unknown>>;
export type ActionAnswer =
  | {
      readonly ok: true;
      readonly output: Output;
      /** Something was left out, because the caller may not read it. */
      readonly hidden: boolean;
      readonly repeated: boolean;
    }
  | ActionFailure;

const messages = {
  "action.unknown": "There is no such action.",
  "access.denied": "You may not do this.",
  "input.invalid": "The input does not fit the action.",
  "data.not_found": "There is no such record.",
  "action.forbidden": "Nobody may do this.",
  "action.failed": "The action failed, and nothing was saved. Tell the operator the number.",
  "action.undeclared":
    "The action did something that its definition does not name. Nothing was saved. Tell the operator the number.",
  "action.too_slow": "The action took longer than 5 seconds. Nothing was saved.",
  "workspace.unavailable": "The workspace cannot be reached. Nothing was saved. Try again later.",
  "system.busy": "Too much is going on at once. Nothing was saved. Try again.",
  "system.outcome_unknown": "Nobody knows whether this was saved. Look before you try again.",
};

export const failure = (code: keyof typeof messages, more: Partial<ActionFailure> = {}): ActionFailure => ({
  ...{ ok: false, code, message: messages[code] },
  ...more,
});

/** For what a later part of the framework will do. Leaving it out without a word would do something else than was asked. */
export const notAvailable = (what: string): ActionFailure => ({
  ...{ ok: false, code: "action.not_available", message: `The framework cannot do this yet: ${what}.` },
});

const ofDatabase = {
  "database.unavailable": "workspace.unavailable",
  "database.busy": "system.busy",
  "database.conflict": "system.busy",
  "database.outcome_unknown": "system.outcome_unknown",
} as const;

/** For an error of the database itself. Undefined for any other. */
export function failureOfDatabase(error: unknown): ActionFailure | undefined {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" && Object.hasOwn(ofDatabase, code)
    ? failure(ofDatabase[code as keyof typeof ofDatabase])
    : undefined;
}

/** With `runsAs` the code may know more than the caller, who then gets only the code and the name of the action. */
export function failureOfData({ code, message, fields }: DataError, { name, runsAs }: CatalogAction): ActionFailure {
  return runsAs === undefined
    ? { ok: false, code, message, ...(fields.length === 0 ? {} : { fields }) }
    : { ok: false, code, message: "A part of the action was refused.", action: name };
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
    if (!isPlain(given)) {
      return { ok: false, wrong: ["The output is no plain object."] };
    }
    const named = Object.keys(output).map((field) => [field, Object.getOwnPropertyDescriptor(given, field)?.value]);
    const checked = check(name, Object.fromEntries(named));
    if (checked.ok) {
      return {
        ok: true,
        values: checked.values,
        extra: Object.keys(given).filter((key) => !Object.hasOwn(output, key)),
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

/**
 * Leaves out each ID that `changes` does not show. It holds only what the caller may read. A state is always left out:
 * nothing here says yet of which record it is, so the caller could learn that of a hidden one.
 */
export function cutFor(action: CatalogAction, values: Output, changes: readonly Change[]) {
  const ids = new Set<unknown>(changes.map(({ id }) => id));
  const isShown = ([name, value]: [string, unknown]): boolean => {
    const type = action.output[name]?.type;
    if (type === "id" || type === "file") {
      return value === null || [value].flat().every((id) => ids.has(id));
    }
    return type !== "state";
  };
  const shown = Object.entries(values).filter(isShown);
  return { output: Object.fromEntries(shown), hidden: shown.length < Object.keys(values).length };
}
