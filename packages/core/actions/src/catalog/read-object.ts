// Reads the objects and lists of a definition without running any code in them (RFC 14 rule 3).
import type { ActionCodeName } from "@unpublished/contracts";
import { entryAt, type Found, inside, type Place } from "./place.ts";

export interface Form {
  /** Such as "true or false". */
  readonly expected: string;
  readonly isNeeded?: true;
  fits(value: unknown): boolean;
  /** What to say of a value that does not fit, if there is more to say than that its form is wrong. */
  explain?(value: unknown): { readonly what: string; readonly fix: string } | undefined;
}
export type Forms = Readonly<Record<string, Form>>;

/** Collects the problems of one definition. */
export class Report {
  readonly found: Found[] = [];
  readonly #actions: readonly string[];

  constructor(actions: readonly string[]) {
    this.#actions = actions;
  }

  /** The message begins with the place. */
  refuse(place: Place, what: string, fix: string, code: ActionCodeName = "action.invalid_definition"): void {
    const message = `${place.path === "" ? "The definition" : place.path} ${what}.`;
    this.found.push({ code, actions: this.#actions, message, fix: `${fix}.`, places: [place] });
  }
}

const getter = Symbol("getter");

/** The own entries of a plain object, or nothing for anything else. One that is undefined counts as absent. */
export function entriesOf(value: unknown): Map<string, unknown> | undefined {
  if (!isPlain(value)) {
    return undefined;
  }
  const entries = Object.keys(value).map((name) => [name, ownValue(value, name)] as const);
  return new Map(entries.filter(([, entry]) => entry !== undefined));
}

export function isPlain(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ownValue(holder: object, name: string | number): unknown {
  const property = Object.getOwnPropertyDescriptor(holder, name);
  return property === undefined || "value" in property ? property?.value : getter;
}

/** Whether the value has this form. Says so if not. */
export function hasForm(report: Report, place: Place, value: unknown, form: Omit<Form, "isNeeded">) {
  if (value !== getter && form.fits(value)) {
    return true;
  }
  const { what, fix } = form.explain?.(value) ?? {
    what: value === getter ? "is a getter" : "has a wrong form",
    fix: `write ${form.expected}`,
  };
  report.refuse(place, what, fix);
  return false;
}

/** The entries that have the right form. Reports the others, those that are absent, and the unknown ones. */
export function readObject(report: Report, place: Place, value: object, forms: Forms): Map<string, unknown> {
  const known = Object.keys(forms);
  const entries = entriesOf(value) ?? new Map<string, unknown>();
  for (const name of entries.keys()) {
    if (!known.includes(name)) {
      report.refuse(
        inside(place, name, known),
        "is unknown",
        `take it out, or write one of these: ${known.join(", ")}`,
      );
    }
  }
  const good = new Map<string, unknown>();
  for (const [name, form] of Object.entries(forms)) {
    const at = inside(place, name, known);
    if (!entries.has(name)) {
      if (form.isNeeded) {
        report.refuse(at, "is missing", `write ${form.expected}`);
      }
    } else if (hasForm(report, at, entries.get(name), form)) {
      good.set(name, entries.get(name));
    }
  }
  return good;
}

/** The entries of a list, in their places. One with a wrong form is reported, and undefined here. */
export function readList<Entry>(
  report: Report,
  place: Place,
  list: readonly unknown[],
  form: { readonly expected: string; fits(value: unknown): value is Entry },
): (Entry | undefined)[] {
  return Array.from({ length: list.length }, (_, index) => {
    const value = ownValue(list, index);
    return hasForm(report, entryAt(place, index), value, form) ? (value as Entry) : undefined;
  });
}
