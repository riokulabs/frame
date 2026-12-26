// What a migration must not change, because records that are there would take a thing or give it back without anybody noting it.
// Then a tent could go to two bookings, or stay taken for nobody.
import type { Collection, Field, Ref, State } from "@unpublished/schema";
import type { Before } from "./hidden-fields.ts";
import { refusal, type UnsupportedChange } from "./refusals.ts";

type StateField = Extract<Field, { type: "state" }>;
const statesOf = ({ fields }: Pick<Collection, "fields">) =>
  fields.filter((field): field is StateField => field.type === "state");
const isSame = (one: Ref) => (other: Ref) => one.owner === other.owner && one.id === other.id;
const isCanceled = ({ category }: State) => category === "canceled";

/** Every state that starts or stops to count as canceled for records that are there. A canceled one takes nothing. */
export function refusedStates({ stored, left }: Before, after: Collection): UnsupportedChange[] {
  if (stored.takes === undefined || after.takes === undefined) {
    return [];
  }
  const [before, now] = [statesOf(stored), statesOf(after)];
  const hidden = statesOf({ fields: left });
  const gone = before
    .filter((field) => !now.some(isSame(field)))
    .flatMap((field) => field.states.filter(isCanceled).map((state) => ({ field, state })));
  const others = now.flatMap((field) => {
    const old = before.find(isSame(field));
    // The states that a record can have in this field already. In a new field, each gets the first one.
    const known =
      (old ?? hidden.find(isSame(field)))?.states ?? field.states.filter(({ id }) => id === field.initial.id);
    return field.states
      .filter((state) => {
        const was = known.find(({ id }) => id === state.id);
        // A field that was not there made nothing count as canceled.
        return was !== undefined && isCanceled(state) !== (old !== undefined && isCanceled(was));
      })
      .map((state) => ({ field, state }));
  });
  return [...gone, ...others].map(({ field, state }) =>
    refusal(
      `${after.name}: fields: ${field.name}: states: ${state.name}`,
      `The state ${state.name} of ${after.name} would start or stop to count as canceled. Records that have it would take ` +
        "what they name, or give it back, and no migration can do that yet.",
      "Take this change back, or add a new state instead.",
    ),
  );
}

/** All records without a seat would get the same one, and it would be given out many times. */
export const isGivenOut = ({ takes = [] }: Collection, { owner, id }: Ref): boolean =>
  takes.some(({ value }) => value?.owner === owner && value.id === id);

/** What its records take would stay taken. */
export const refusedRemovalOfTaking = ({ name }: Collection) =>
  refusal(
    `${name}: takes`,
    `${name} cannot be removed, because its records take something. No migration can give that back yet.`,
    "Take this change back.",
  );
