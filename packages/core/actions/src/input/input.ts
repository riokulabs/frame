// Checks what a caller gives to an action (RFC 14 rules 36 to 44). It comes from strangers, so no answer holds a value.
import {
  type Actions,
  type CatalogAction,
  type CatalogField,
  type Checked,
  type Fault,
  type Refusal,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { checkSeveral } from "@unpublished/data";
import { checkValue, type ValueShape } from "@unpublished/schema";
import { isPlain } from "../plain-object.ts";

export { UnknownName, withNames } from "./names.ts";

const mostFaults = 20;
const mostOptions = 20;
const longestName = 100;
const versions = ["version", "expectedEditVersion"] as const;

type Outcome = { readonly value?: unknown } | { readonly faults: readonly string[] };

/** What a check has to know of an action. A job has the same without a target. */
type Checkable = Pick<CatalogAction, "name" | "input" | "source" | "target" | "takesVersion">;

/** The checks of these actions. They do not know who asks: whoever calls them checks the right first (rule 63). */
export function inputChecker(catalog: readonly Checkable[]): Actions["checkInput"] {
  const actions = new Map(catalog.map((action) => [action.name, action]));
  return (name, input) => {
    const action = actions.get(name);
    return action === undefined ? { ok: false, code: "action.unknown" } : checkFields(action, input);
  };
}

function checkFields(action: Checkable, input: unknown): Checked | Refusal {
  const given = entriesOf(input);
  if (given === undefined) {
    return refusal([{ message: "Expected: an object with the fields of this action." }]);
  }
  const faults: Fault[] = [];
  const values: [name: string, value: unknown][] = [];
  for (const [name, field] of Object.entries(action.input)) {
    const isLeftOut = isLink(action, name) && isUnavailable(given.get(name));
    const outcome = checkField(field, isLeftOut ? undefined : given.get(name), action.target !== undefined);
    given.delete(name);
    if ("faults" in outcome) {
      faults.push(...outcome.faults.map((message) => ({ field: name, message })));
    } else if ("value" in outcome) {
      values.push([name, outcome.value]);
    }
  }
  const seen = action.takesVersion ? takeVersion(given, faults) : undefined;
  // What is left has no meaning here. One fault more than are named shows that there are more.
  for (const name of given.keys()) {
    if (faults.length > mostFaults) {
      break;
    }
    faults.push({ field: safeText(name.slice(0, longestName)), message: "Expected: no field with this name." });
  }
  if (faults.length > 0) {
    return refusal(faults);
  }
  return { ok: true, values: Object.fromEntries(values), ...(seen === undefined ? {} : { seen }) };
}

const refusal = (faults: readonly Fault[]): Refusal => ({
  ok: false,
  code: "input.invalid",
  faults: faults.slice(0, mostFaults),
  more: faults.length > mostFaults,
});

/** Nothing for anything but a plain object without getters. An entry that is undefined counts as absent. */
function entriesOf(input: unknown): Map<string, unknown> | undefined {
  if (!isPlain(input)) {
    return undefined;
  }
  const entries = new Map<string, unknown>();
  for (const name of Object.keys(input)) {
    const property = Object.getOwnPropertyDescriptor(input, name);
    if (property === undefined || !("value" in property)) {
      return undefined;
    }
    if (property.value !== undefined) {
      entries.set(name, property.value);
    }
  }
  return entries;
}

const holdsSeveral = ({ settings }: CatalogField): boolean => settings.many === true;

/** Whether this field of an action of the model holds one relation. The target and the ID of a new record are none. */
const isLink = ({ source, target, input }: Checkable, name: string): boolean =>
  source !== "code" &&
  name !== target &&
  input[name]?.type === "id" &&
  input[name].settings.new !== true &&
  !holdsSeveral(input[name]);

/** What somebody got in place of a link that they may not see. It counts as not given (RFC 24 rule 57). */
function isUnavailable(given: unknown): boolean {
  const entries = entriesOf(given);
  return entries?.size === 1 && entries.get("unavailable") === true;
}

/** Without a value and without faults, the field stays absent. */
function checkField(field: CatalogField, given: unknown, hasRecord: boolean): Outcome {
  if (given === undefined) {
    if (Object.hasOwn(field.settings, "default")) {
      return { value: copyOf(field.settings.default) };
    }
    return field.required ? { faults: ["Expected: a value."] } : {};
  }
  if (given === null) {
    return field.nullable ? { value: null } : { faults: ["Expected: a value that is not null."] };
  }
  if (holdsSeveral(field)) {
    return checkSeveral(field, Array.isArray(given) ? given : entriesOf(given), hasRecord);
  }
  if (given === "" && field.notEmpty) {
    return { faults: ["Expected: a text that is not empty."] };
  }
  const type = field.type === "file" ? "id" : field.type;
  const outcome = checkValue({ ...field.settings, type } as ValueShape, given);
  if (outcome.ok) {
    return { value: outcome.value };
  }
  const expected = field.type === "enum" ? [`one of these: ${optionsOf(field)}`] : outcome.faults;
  return { faults: expected.map((fault) => `Expected: ${fault}.`) };
}

function optionsOf({ settings }: CatalogField): string {
  const options = settings.options as readonly string[];
  const more = options.length - mostOptions;
  return `${options.slice(0, mostOptions).map(safeValue).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** Each answer gets its own, because code may change its input. A default with parts has only texts and null inside. */
const copyOf = (value: unknown) => (typeof value === "object" ? { ...value } : value);

/** Takes both out of `given`, so that they do not count as unknown (rule 43). */
function takeVersion(given: Map<string, unknown>, faults: Fault[]): Checked["seen"] {
  const [version, expectedEditVersion] = versions.map((name) => {
    const value = given.get(name);
    given.delete(name);
    return value;
  });
  if (version !== undefined && expectedEditVersion !== undefined) {
    faults.push({ field: "expectedEditVersion", message: "Expected: only one of version and expectedEditVersion." });
    return undefined;
  }
  // null is a wrong value, and not an absent one.
  const [field, value] =
    version === undefined ? (["expectedEditVersion", expectedEditVersion] as const) : (["version", version] as const);
  if (value === undefined) {
    return undefined;
  }
  if (!isVersion(value)) {
    faults.push({ field, message: "Expected: a whole number from 1, in the safe range of JavaScript." });
    return undefined;
  }
  return field === "version" ? { version: value } : { expectedEditVersion: value };
}

const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1;
