// What a record takes: a room for a period, and some minutes for cleaning it. Or three of the ten chairs in it.
import type { Collection, Field, Take } from "@unpublished/schema";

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
  /** The field of the thing that says how many there are, by owner and ID. `thing`: it is taken as a whole. */
  readonly countsWith: string;
}

/** `filled` has every field that the collection knows. A deleted record takes nothing, and is not asked for here. */
export function takenBy(
  { takes = [], fields }: Collection,
  filled: readonly { readonly field: Field; readonly value: unknown }[],
): Taken[] {
  const valueIn = (owner: string, id: string) =>
    filled.find(({ field }) => field.owner === owner && field.id === id)?.value ?? null;
  const isCanceled = fields.some((field) => {
    const value = field.type === "state" ? valueIn(field.owner, field.id) : null;
    return field.type === "state" && field.states.some(({ id, category }) => id === value && category === "canceled");
  });
  return isCanceled ? [] : takes.flatMap((take) => takenWith(take, valueIn));
}

function takenWith(
  { id: entry, thing: link, during, after = 0, of, amount: number }: Take,
  valueIn: (owner: string, id: string) => unknown,
) {
  const thing = valueIn(link.owner, link.id);
  if (typeof thing !== "string") {
    return [];
  }
  // Both fields are required, so there is always a number.
  const amount = number === undefined ? 1 : Number(valueIn(number.owner, number.id));
  const what = { entry, thing, countsWith: of === undefined ? "thing" : `${of.owner}.${of.id}`, amount };
  if (during === undefined) {
    return [what];
  }
  const period = valueIn(during.owner, during.id) as { readonly start: string; readonly end: string | null } | null;
  return period === null ? [] : [{ ...what, startsAt: period.start, ...endOf(period.end, after) }];
}

/** The last moment that a field can have. */
const lastMoment = Date.parse("9999-12-31T23:59:59.999Z");

function endOf(end: string | null, minutes: number): Pick<TakenTime, "endsAt"> {
  const moment = end === null ? undefined : Date.parse(end) + minutes * 60_000;
  return moment === undefined || moment > lastMoment ? {} : { endsAt: new Date(moment).toISOString() };
}
