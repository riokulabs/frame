// Values that have parts (RFC 14 rules 45 and 46).
import { checkDatetime, checkLocal, checkZone, millisecondsOf } from "./moments.ts";
import { checkDecimal } from "./numbers.ts";
import type { PartedType } from "./shape.ts";

type Parts = Readonly<Record<string, unknown>>;
type CheckPart = (part: unknown, parts: Parts) => string | undefined;

const checkCurrency: CheckPart = (part) =>
  typeof part === "string" && /^[A-Z]{3}$/.test(part) ? undefined : "three letters from A to Z";

const checkEnd: CheckPart = (end, { start }) => {
  if (end === null) {
    return undefined;
  }
  const [from, to] = [millisecondsOf(start), millisecondsOf(end)];
  if (end !== undefined && to === undefined) {
    return `null, or ${checkDatetime(end)}`;
  }
  // With a wrong start there is nothing to compare.
  return to !== undefined && (from === undefined || to > from) ? undefined : "null, or later than start";
};

/** The parts of each type, in the order in which their faults are named. */
const forms: Readonly<Record<PartedType, readonly (readonly [name: string, check: CheckPart])[]>> = {
  money: [
    ["amount", (part) => checkDecimal(part, 19, 4)],
    ["currency", checkCurrency],
  ],
  zonedDatetime: [
    ["local", checkLocal],
    ["zone", checkZone],
  ],
  period: [
    ["start", checkDatetime],
    ["end", checkEnd],
  ],
};

export const isParted = (type: string): type is PartedType => Object.hasOwn(forms, type);

/** The faults, or a copy of the value. Each part is read once. */
export function checkParts(type: PartedType, value: unknown): { faults: string[] } | { copy: Parts } {
  const form = forms[type];
  const names = form.map(([name]) => name);
  const parts = entriesOf(value);
  if (parts === undefined) {
    return { faults: [`an object with ${names.join(" and ")}`] };
  }
  const copy = Object.fromEntries(names.map((name) => [name, parts.get(name)]));
  const faults = form.flatMap(([name, check]) => {
    const fault = check(copy[name], copy);
    return fault === undefined ? [] : [`${name}: ${fault}`];
  });
  if ([...parts.keys()].some((name) => !names.includes(name))) {
    faults.push(`no other parts than ${names.join(" and ")}`);
  }
  return faults.length > 0 ? { faults } : { copy };
}

/** The own entries of a plain object without getters. One that is undefined counts as absent. */
function entriesOf(value: unknown): Map<string, unknown> | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return undefined;
  }
  const entries = new Map<string, unknown>();
  for (const name of Object.keys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, name);
    if (property === undefined || !("value" in property)) {
      return undefined;
    }
    if (property.value !== undefined) {
      entries.set(name, property.value);
    }
  }
  return entries;
}
