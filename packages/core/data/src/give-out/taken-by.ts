// What a record takes: a room for a period, and some minutes for cleaning it. Or three of the ten chairs in it, or one seat.
import { fold } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Collection, Field, Take } from "@unpublished/schema";
import type { RecordChange } from "../history/history.ts";

/** From its start to its end, which is not part of it. Nothing there: it has no start, or no end. */
export interface TakenTime {
  readonly startsAt?: string;
  readonly endsAt?: string;
}
/** So much of a thing that there are several of, such as chairs in a room. */
export interface TakenPart extends TakenTime {
  readonly amount: number;
}
export interface Taken extends TakenPart {
  /** The ID of the entry in `takes`. */
  readonly entry: string;
  /** The ID of the record that is taken. */
  readonly thing: string;
  /**
   * The field of the thing that says how many there are, or the entry that gives out values, by owner and ID. `thing`: it is taken
   * as a whole.
   */
  readonly countsWith: string;
  /** Which seat it is, for an entry that gives out values. Two spellings of a text are one seat. */
  readonly value?: string;
}

export type CountedTogether = Pick<Taken, "thing" | "countsWith" | "value">;
/** Only what has the same key is counted together: chairs with chairs, and never with the tables of the same room. */
export const keyOf = ({ thing, countsWith, value = "" }: CountedTogether) => `${thing} ${countsWith} ${value}`;

export const partsOf = ({ thing, during, amount, value }: Take) =>
  [thing, during, amount, value].filter((part) => part !== undefined);

/** All that says what a record takes. */
export const fieldsOf = ({ takes = [], fields }: Collection): readonly Field[] =>
  fields.filter(
    ({ owner, id, type }) =>
      type === "state" || takes.some((take) => partsOf(take).some((one) => one.owner === owner && one.id === id)),
  );

/**
 * What a new record has at the end of the action that made it. Several parts of the action can have changed it, and each value stands
 * in the changes as its column gives it back. One that never had a value is not in them.
 */
export const valuesIn = (collection: Collection, runs: readonly Pick<RecordChange, "fields">[]) => {
  const changes = runs.flatMap(({ fields }) => fields);
  return fieldsOf(collection).map((field) => ({
    field,
    value: changes.findLast(({ field: { owner, id } }) => owner === field.owner && id === field.id)?.now ?? null,
  }));
};

/** `filled` has every field that the collection knows. A deleted record takes nothing, and is not asked for here. */
export function takenBy(
  { owner, takes = [], fields }: Collection,
  filled: readonly { readonly field: Field; readonly value: unknown }[],
): Taken[] {
  const filledIn = (ref: Ref) => filled.find(({ field }) => field.owner === ref.owner && field.id === ref.id);
  const valueIn: ValueIn = (ref) => filledIn(ref)?.value ?? null;
  // Each option of an enum is what it is: an app may have `vip` and `VIP`.
  const seatIn: ValueIn = (ref) => {
    const value = valueIn(ref);
    if (typeof value !== "string" || filledIn(ref)?.field.type !== "string") {
      return value;
    }
    // No new text has white space around it, but one from before the field was given out can.
    const text = fold(value.trim());
    return text === "" ? null : text;
  };
  const isCanceled = fields.some((field) => {
    const value = field.type === "state" ? valueIn(field) : null;
    return field.type === "state" && field.states.some(({ id, category }) => id === value && category === "canceled");
  });
  return isCanceled ? [] : takes.flatMap((take) => takenWith(take, owner, valueIn, seatIn));
}

type ValueIn = (field: Ref) => unknown;

function takenWith(
  { id: entry, thing: link, during, after = 0, of, amount: size, value: seat }: Take,
  owner: string,
  valueIn: ValueIn,
  seatIn: ValueIn,
) {
  const thing = valueIn(link);
  const value = seat === undefined ? undefined : seatIn(seat);
  if (typeof thing !== "string" || value === null) {
    return [];
  }
  // Both fields are required, so there is always a number.
  const amount = size === undefined ? 1 : Number(valueIn(size));
  const number = of === undefined ? "thing" : `${of.owner}.${of.id}`;
  const what =
    value === undefined
      ? { entry, thing, countsWith: number, amount }
      : { entry, thing, countsWith: `${owner}.${entry}`, amount, value: String(value) };
  if (during === undefined) {
    return [what];
  }
  const period = valueIn(during) as { readonly start: string; readonly end: string | null } | null;
  return period === null ? [] : [{ ...what, startsAt: period.start, ...endOf(period.end, after) }];
}

/** The last moment that a field can have. */
const lastMoment = Date.parse("9999-12-31T23:59:59.999Z");

function endOf(end: string | null, minutes: number): Pick<TakenTime, "endsAt"> {
  const moment = end === null ? undefined : Date.parse(end) + minutes * 60_000;
  return moment === undefined || moment > lastMoment ? {} : { endsAt: new Date(moment).toISOString() };
}
