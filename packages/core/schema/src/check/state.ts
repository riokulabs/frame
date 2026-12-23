// Checks the state fields of a collection (RFC 13 rules 24 to 28).
import type { JsonPlace } from "@unpublished/contracts";
import { listOf, shownValue } from "../shown.ts";
import type { FieldEntry, Mode } from "./field.ts";
import type { FileCheck, Keys } from "./file-check.ts";
import { checkId, checkName, formOf, idFormOf } from "./names.ts";
import {
  checkStateName,
  checkTransitions,
  type Entry,
  entriesIn,
  objectsIn,
  refuseReserved,
  sameAt,
} from "./transitions.ts";

const categories = ["new", "active", "waiting", "done", "canceled"];
const effects = ["live", "locked", "archived"];

/** `id`, `name` and `type` are needed too, but that is checked for every field. */
const ofField: Keys = {
  needed: {
    initial: "the name of a state",
    states: "a list of at least one state",
    transitions: "a list of transitions",
  },
  optional: { id: "", name: "", type: "", personal: "true or false" },
};
const ofState: Keys = {
  needed: { id: idFormOf("st"), name: formOf("state"), category: `one of these: ${listOf(categories)}` },
  optional: { effects: `a list with some of these: ${listOf(effects)}` },
};

/** Gets all of them at once, because no two transitions of a collection may have the same action (RFC 13 rule 27). */
export function checkStates(file: FileCheck, fields: readonly FieldEntry[], mode: Mode): void {
  if (mode === "append-only") {
    for (const { place } of fields) {
      const message = "A state field cannot stand here: a record of an append-only collection never changes.";
      const fix = 'take the field out, or make "mode" normal.';
      file.refuse("schema.invalid_value", [[...place, "type"]], message, fix);
    }
    return;
  }
  checkTransitions(
    file,
    fields.flatMap((field) => {
      const { transitions, states } = checkStateField(file, field);
      return transitions.map((transition) => ({ ...transition, states }));
    }),
  );
}

/** Checks everything but the transitions. Gives those, and the names of the states if they are known. */
function checkStateField(file: FileCheck, { place, value }: FieldEntry) {
  const found = new Set(file.keysOf(place, value, ofField));
  const at = (key: string): Entry => ({ place: [...place, key], value: value[key] });
  if (found.has("personal") && typeof value.personal !== "boolean") {
    refuseValue(file, at("personal"), "true or false");
  }
  let states: unknown[] | undefined;
  if (found.has("states")) {
    const entries = entriesIn(file, at("states"), 1, "a list of at least one state");
    const objects = objectsIn(file, entries, 'state. A state is an object with "id", "name" and "category"');
    // Also those with a wrong name, so that one mistake is one problem.
    states = Array.isArray(value.states) ? objects.map((state) => state.value.name) : undefined;
    refuseReserved(file, objects, "name", "state");
    refuseSameStates(file, objects);
    for (const state of objects) {
      checkState(file, state);
    }
  }
  if (found.has("initial")) {
    checkStateName(file, at("initial"), states);
  }
  const transitions = found.has("transitions") ? entriesIn(file, at("transitions"), 0, "a list of transitions") : [];
  return {
    transitions: objectsIn(file, transitions, 'transition. A transition is an object with "action", "from" and "to"'),
    states,
  };
}

/** States that have both the ID and the name in common are one problem, at the whole states (rule 26). */
function refuseSameStates(file: FileCheck, states: FieldEntry[]): void {
  const [byId, byName] = [sameAt(file, states, "id"), sameAt(file, states, "name")];
  const textOf = (same: readonly Entry[]) => JSON.stringify(same.map(({ place }) => place));
  const ofName = new Set(byName.map(textOf));
  const inBoth = new Set(byId.map(textOf).filter((text) => ofName.has(text)));
  const refuse = (same: readonly FieldEntry[], what: string, placeOf: (entry: FieldEntry) => JsonPlace) => {
    const [first, ...others] = same.map(placeOf);
    if (first !== undefined) {
      const message = `${same.length} states of this field have the same ${what}.`;
      file.refuse("schema.duplicate_state", [first, ...others], message, "give each its own ID and name.");
    }
  };
  for (const [groups, key, what] of [
    [byId, "id", "ID"],
    [byName, "name", "name"],
  ] as const) {
    for (const same of groups) {
      const shown = `${what} ${shownValue(same[0]?.value[key])}`;
      if (!inBoth.has(textOf(same))) {
        refuse(same, shown, ({ place }) => [...place, key]);
      } else if (key === "id") {
        refuse(same, `${shown} and the same name ${shownValue(same[0]?.value.name)}`, ({ place }) => place);
      }
    }
  }
}

function checkState(file: FileCheck, { place, value }: FieldEntry): void {
  // Its ID and name are reported already, but nothing else of it.
  const isTwice = file.isClosed(place);
  const found = new Set(file.keysOf(place, value, ofState));
  const at = (key: string): Entry => ({ place: [...place, key], value: value[key] });
  if (found.has("id") && !isTwice) {
    checkId(file, [...place, "id"], "st", value.id);
  }
  if (found.has("name") && !isTwice) {
    checkName(file, [...place, "name"], "state", value.name);
  }
  if (found.has("category") && !categories.includes(value.category as string)) {
    refuseValue(file, at("category"), `one of these: ${listOf(categories)}`);
  }
  if (found.has("effects")) {
    const entries = entriesIn(file, at("effects"), 0, `a list with some of these: ${listOf(effects)}`);
    file.refuseTwice(entries);
    for (const entry of entries.filter((effect) => !file.isClosed(effect.place))) {
      if (!effects.includes(entry.value as string)) {
        refuseValue(file, entry, `one of these: ${listOf(effects)}`);
      }
    }
  }
}

function refuseValue(file: FileCheck, { place, value }: Entry, allowed: string): void {
  const message = `${shownValue(value)} cannot stand here. It has to be ${allowed}.`;
  file.refuse("schema.invalid_value", [place], message, "write such a value.");
}
