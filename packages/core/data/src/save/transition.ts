// What may move the state of a record, and what a state forbids (RFC 24 rules 18 to 22).
import type { RecordValues, Ref } from "@unpublished/contracts";
import { type Collection, type Field, nameIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { changeOf, type Filled, refuseFaults } from "./content.ts";
import type { Current } from "./current.ts";

type StateField = Extract<Field, { type: "state" }>;

export interface Move {
  readonly field: StateField;
  readonly transition: StateField["transitions"][number];
  /** What has to have a value afterwards. Only these can be given. */
  readonly needed: readonly Field[];
}

export function moveOf(collection: Collection, action: string): Move {
  for (const field of collection.fields) {
    const transition = field.type === "state" ? field.transitions.find((one) => one.action === action) : undefined;
    if (field.type === "state" && transition !== undefined) {
      return { field, transition, needed: collection.fields.filter((one) => isIn(transition.require, one)) };
    }
  }
  // Such a collection has no state field.
  throw collection.mode === "append-only"
    ? onlyAdded()
    : new TypeError(`${collection.name} has no transition with this name.`);
}

const isIn = (refs: readonly Ref[], { owner, id }: Field) => refs.some((ref) => ref.owner === owner && ref.id === id);

/** The state stands with the fields that are given, so it is compared, written and kept in the history like them. */
export function givenBy(
  collection: Collection,
  { field, transition, needed }: Move,
  values: RecordValues,
  isReadable: (field: Field) => boolean,
): Filled[] {
  const given = changeOf({ ...collection, fields: needed }, values, { isReadable });
  return [...given, { name: nameIn(collection, field), field, value: transition.to.id, isGiven: true }];
}

const onlyAdded = () =>
  new RaisedDataError("data.append_only", "A record of this collection is only added, never changed.");

/** Tells the collection and nothing else, because a state can be hidden. */
export function refuseFixed(collection: Collection, current: Pick<Current, "values">, move?: Move): void {
  if (collection.mode === "append-only") {
    throw onlyAdded();
  }
  refuseLocked(collection, current, move);
}

/** Also for a record of an append-only collection, which a deletion can take along. */
export function refuseLocked({ name }: Collection, { values }: Pick<Current, "values">, move?: Move): void {
  const states = [...values].flatMap(([field, value]) =>
    field.type === "state" ? [{ field, value, state: field.states.find(({ id }) => id === value) }] : [],
  );
  if (states.some(({ state }) => state === undefined)) {
    const message = `This record of ${name} is in a state that only a newer release knows.`;
    throw new RaisedDataError("migration.unknown_state", message);
  }
  const isLocked = states.some(
    ({ field, value, state }) => state?.effects.includes("locked") && !(field === move?.field && leaves(move, value)),
  );
  if (isLocked) {
    throw new RaisedDataError("data.locked", `This record of ${name} is locked by its state.`);
  }
}

/** From a state that it does not start from, it would leave as well. That it cannot do so is told by `checkStart`. */
const leaves = ({ transition: { from, to } }: Move, value: unknown) =>
  value !== to.id || !from.some(({ id }) => id === value);

/** `isOpen` says whether everybody who asks may read the state that the record is in. */
export function checkStart({ field, transition }: Move, { values }: Pick<Current, "values">, isOpen: boolean): void {
  const now = values.get(field);
  if (transition.from.some(({ id }) => id === now)) {
    return;
  }
  const nameOf = (wanted: unknown) => field.states.find(({ id }) => id === wanted)?.name;
  const names = transition.from.flatMap(({ id }) => nameOf(id) ?? []).join(" or ");
  const present = isOpen ? ` It is in the state ${nameOf(now)}.` : "";
  throw new RaisedDataError("state.not_allowed", `This is possible only in the state ${names}.${present}`);
}

/** `after` is the record as it will be. */
export function checkEnd({ needed }: Move, after: readonly Filled[]): void {
  const empty = after.filter(({ field, value }) => needed.includes(field) && (value === null || value === ""));
  refuseFaults(new Map(empty.map(({ name }) => [name, "a value"])));
}
