// Checks a value that holds several links or files (RFC 14 rules 71 and 72).
import type { CatalogField } from "@unpublished/contracts";
import { checkValue } from "@unpublished/schema";

type Outcome = { readonly value: unknown } | { readonly faults: readonly [string] };

const parts = ["add", "remove"] as const;

const fault = (message: string): Outcome => ({ faults: [message] });

export const holdsSeveral = ({ settings }: CatalogField): boolean => settings.many === true;

/**
 * `given` is a list, which replaces the whole value, or the entries of an object, which change single links. It is
 * undefined for anything else. A new record has nothing to change, so there `hasRecord` is false.
 */
export function checkSeveral(
  { notEmpty }: CatalogField,
  given: readonly unknown[] | ReadonlyMap<string, unknown> | undefined,
  hasRecord: boolean,
): Outcome {
  const seen = new Set<unknown>();
  if (Array.isArray(given)) {
    return given.length === 0 && notEmpty ? fault("Expected: a list that is not empty.") : checkList(given, "", seen);
  }
  if (!hasRecord) {
    return fault("Expected: a list of IDs.");
  }
  const entries = given instanceof Map ? given : new Map<string, unknown>();
  const named = parts.filter((part) => entries.has(part));
  if (named.length === 0 || named.length < entries.size) {
    return fault('Expected: a list of IDs, or an object with "add", "remove" or both.');
  }
  const value: Record<string, unknown> = {};
  for (const part of named) {
    const outcome = checkList(entries.get(part), part, seen);
    if ("faults" in outcome) {
      return outcome;
    }
    value[part] = outcome.value;
  }
  return { value };
}

/** Gives a copy, or the first fault. `seen` holds the IDs so far, also those of the other list. */
function checkList(list: unknown, part: string, seen: Set<unknown>): Outcome {
  if (!Array.isArray(list)) {
    return fault(`Expected: ${part}: a list of IDs.`);
  }
  const copy: unknown[] = [];
  for (let index = 0; index < list.length; index += 1) {
    // Neither a gap nor a getter has a value here.
    const id: unknown = Object.getOwnPropertyDescriptor(list, index)?.value;
    const outcome = checkValue({ type: "id" }, id);
    if (!outcome.ok) {
      return fault(`Expected: ${part}[${index}]: ${outcome.faults.join(", ")}.`);
    }
    if (seen.has(id)) {
      return fault(`The ID at ${part}[${index}] stands twice.`);
    }
    seen.add(id);
    copy.push(id);
  }
  return { value: copy };
}
