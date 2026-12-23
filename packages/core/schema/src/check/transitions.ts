// Checks the transitions of a state field, and the names of states in them (RFC 13 rules 24, 25 and 27).
import type { JsonPlace } from "@unpublished/contracts";
import { listOf, shownValue } from "../shown.ts";
import type { FileCheck, Keys } from "./file-check.ts";
import { checkName, formOf, hasForm, type NameKind } from "./names.ts";

export interface Entry<Value = unknown> {
  readonly place: JsonPlace;
  readonly value: Value;
}
type Content = Readonly<Record<string, unknown>>;

/** `states` are the names in its field, or undefined when these cannot be known. */
export type TransitionEntry = Entry<Content> & { readonly states: readonly unknown[] | undefined };

const keys: Keys = {
  needed: { action: formOf("action"), from: "a list of at least one state", to: "the name of a state" },
  optional: { require: "a list of fields", event: formOf("event") },
};

/** The entries of a list. Reports a value that is no list, or one with fewer than `least` entries. */
export function entriesIn(file: FileCheck, { place, value }: Entry, least: 0 | 1, what: string): Entry[] {
  if (Array.isArray(value) && value.length >= least) {
    return value.map((entry, index) => ({ place: [...place, index], value: entry }));
  }
  const message = `${shownValue(value)} cannot stand here. It has to be ${what}.`;
  file.refuse("schema.invalid_value", [place], message, "write such a list.");
  return [];
}

/** Those entries that are objects. Reports the others. */
export function objectsIn(file: FileCheck, entries: readonly Entry[], what: string): Entry<Content>[] {
  return entries.flatMap(({ place, value }) => {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return [{ place, value: value as Content }];
    }
    const message = `${shownValue(value)} is no ${what}.`;
    file.refuse("schema.invalid_value", [place], message, "write such an object.");
    return [];
  });
}

/** A reserved name is reported as one, also when it stands twice (rule 18). So this comes before `sameAt`. */
export function refuseReserved(file: FileCheck, entries: readonly Entry<Content>[], key: string, kind: NameKind): void {
  for (const { place, value } of entries) {
    // Of a name with the right form, only the reserved ones are refused.
    if (!file.isClosed([...place, key]) && hasForm(kind, value[key])) {
      checkName(file, [...place, key], kind, value[key]);
    }
  }
}

/** The entries with the same text at `key`, for each text that is there more than once. */
export function sameAt(file: FileCheck, entries: readonly Entry<Content>[], key: string): Entry<Content>[][] {
  const named = entries.filter(({ place, value }) => typeof value[key] === "string" && !file.isClosed([...place, key]));
  return [...Map.groupBy(named, ({ value }) => value[key]).values()].filter((same) => same.length > 1);
}

/** Without `states`, nothing is checked. */
export function checkStateName(file: FileCheck, { place, value }: Entry, states: TransitionEntry["states"]): void {
  if (states !== undefined && !states.includes(value)) {
    const there = states.length === 0 ? "It has none" : `These are its states: ${listOf(states)}`;
    const message = `${shownValue(value)} is no state of this field. ${there}.`;
    file.refuse("schema.unknown_state", [place], message, "write one of these.");
  }
}

/** `transitions` are those of all state fields of the collection. */
export function checkTransitions(file: FileCheck, transitions: readonly TransitionEntry[]): void {
  refuseReserved(file, transitions, "action", "action");
  for (const [first, ...others] of sameAt(file, transitions, "action")) {
    if (first !== undefined) {
      const placeOf = ({ place }: Entry): JsonPlace => [...place, "action"];
      const message = `${others.length + 1} transitions of this collection have the action ${shownValue(first.value.action)}.`;
      file.refuse(
        "schema.duplicate_transition",
        [placeOf(first), ...others.map(placeOf)],
        message,
        "give each its own action.",
      );
    }
  }
  for (const transition of transitions) {
    checkTransition(file, transition);
  }
}

function checkTransition(file: FileCheck, { place, value, states }: TransitionEntry): void {
  const found = new Set(file.keysOf(place, value, keys));
  const at = (key: string): Entry => ({ place: [...place, key], value: value[key] });
  for (const kind of ["action", "event"] as const) {
    if (found.has(kind)) {
      checkName(file, [...place, kind], kind, value[kind]);
    }
  }
  if (found.has("to")) {
    checkStateName(file, at("to"), states);
  }
  if (found.has("from")) {
    const from = entriesIn(file, at("from"), 1, "a list of at least one state");
    for (const entry of from) {
      checkStateName(file, entry, states);
    }
    // Of an unknown state, nothing else is checked.
    file.refuseTwice(from.filter((entry) => !file.isClosed(entry.place)));
  }
  if (found.has("require")) {
    const required = entriesIn(file, at("require"), 0, "a list of fields");
    file.refuseTwice(required);
    // Whether there is such a field is known only when the files are merged.
    for (const entry of required.filter((name) => !file.isClosed(name.place) && !hasForm("field", name.value))) {
      const message = `${shownValue(entry.value)} cannot be the name of a field. That is ${formOf("field")}.`;
      file.refuse("schema.invalid_value", [entry.place], message, "write the name of a field.");
    }
  }
}
