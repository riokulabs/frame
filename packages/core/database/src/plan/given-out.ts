// What a migration does with the entries of `takes`. A new one has given out nothing yet for the records that are there, and neither
// has one whose collection can count other records as canceled from now on. So what their records take is worked out anew.
import { isDeepStrictEqual } from "node:util";
import type { Collection, Field, Ref, State, Take } from "@unpublished/schema";
import type { Change } from "./compare.ts";
import { compareLists } from "./compare-lists.ts";
import * as work from "./cost.ts";
import type { Before } from "./hidden-fields.ts";
import type { Migration } from "./migration.ts";
import { refusal, refusedSetting, type UnsupportedChange } from "./refusals.ts";

type StateField = Extract<Field, { type: "state" }>;
const statesOf = ({ fields }: Collection) => fields.filter((field): field is StateField => field.type === "state");
const isSame = (one: Ref) => (other: Ref) => one.owner === other.owner && one.id === other.id;
const isCanceled = ({ category }: State) => category === "canceled";

/** Whether it can change for a record that is there whether it is canceled. A canceled one takes nothing. */
function changesWhoIsCanceled({ stored }: Before, after: Collection): boolean {
  const [before, now] = [statesOf(stored), statesOf(after)];
  const isGone = before.some((field) => !now.some(isSame(field)) && field.states.some(isCanceled));
  return (
    isGone ||
    now.some((field) => {
      const old = before.find(isSame(field));
      // The states that a record can have in this field already. In a new field, each gets the first one.
      const known = old?.states ?? field.states.filter(({ id }) => id === field.initial.id);
      return field.states.some((state) => {
        const was = known.find(({ id }) => id === state.id);
        // A field that was not there made nothing count as canceled.
        return was !== undefined && isCanceled(state) !== (old !== undefined && isCanceled(was));
      });
    })
  );
}

/** What one entry becomes, for `compareModels` to make a change of it. */
export interface TakeChange {
  /** The ID of the entry. */
  readonly part: string;
  readonly change: "add" | "remove" | "rule";
  readonly work: work.Work;
  readonly from?: unknown;
  readonly to?: unknown;
}

/** `isShown`: its plugin comes back. Nobody could change its records meanwhile, but what they take could be deleted. */
export function changesOfTakes(
  before: Before,
  after: Collection,
  isShown: boolean,
): (TakeChange | UnsupportedChange)[] {
  const { takes: old = [] } = before.collection;
  const { takes: next = [] } = after;
  const { added, kept, gone, isMoved } = compareLists(old, next, ({ id }) => id);
  const isAnew = isShown || changesWhoIsCanceled(before, after);
  return [
    ...added.map((to) => ({ part: to.value.id, change: "add", work: work.takenAnew, to }) as const),
    ...kept.flatMap(([was, now]): (TakeChange | UnsupportedChange)[] => {
      const { after: minutes = 0, ...others } = was;
      const { after: later = 0, ...rest } = now;
      if (!isDeepStrictEqual(others, rest)) {
        return [refusedSetting(`${after.name}: takes`, was.id, others, rest)];
      }
      return [
        ...(minutes === later
          ? []
          : [
              {
                part: now.id,
                change: "rule",
                work: work.nothing,
                from: { after: minutes },
                to: { after: later },
              } as const,
            ]),
        ...(isAnew ? [{ part: now.id, change: "rule", work: work.takenAnew } as const] : []),
      ];
    }),
    ...(isMoved
      ? [
          {
            part: "takes",
            change: "rule",
            work: work.nothing,
            from: old.map(({ id }) => id),
            to: next.map(({ id }) => id),
          } as const,
        ]
      : []),
    ...gone.map((from) => ({ part: from.id, change: "remove", work: work.givenBack, from }) as const),
  ];
}

export interface TakeEntry {
  readonly collection: Ref;
  /** The ID of the entry in `takes`. */
  readonly entry: string;
}

/** An index has a list in its place, so it is never one of these. */
const entryOf = ({ collection, part = "" }: Change): TakeEntry => ({ collection, entry: part });

/**
 * The entries whose rows this migration works out anew, for the records that are there. `runs` does not decide it: nobody
 * compares that in a file, so another version could have written something else. Another `after` has a `from`.
 */
export const entriesAnew = ({ changes, model }: Pick<Migration, "changes" | "model">): readonly TakeEntry[] =>
  changes
    .filter(
      ({ collection, field, part, change, from }) =>
        field === undefined &&
        (change === "add" || (change === "rule" && from === undefined)) &&
        model.collections.find(isSame(collection))?.takes?.some(({ id }) => id === part) === true,
    )
    .map(entryOf);

/** Those that are gone, and whose rows go too. */
export const entriesGone = ({ changes }: Pick<Migration, "changes">): readonly TakeEntry[] =>
  changes
    .filter(({ field, part, change, from }) => {
      const isEntry = typeof from === "object" && from !== null && "thing" in from;
      return field === undefined && part !== undefined && change === "remove" && isEntry;
    })
    .map(entryOf);

/** All records without a seat would get the same one, and all bookings without a time too. Then it would be given out many times. */
export const isGivenOut = ({ takes = [] }: Collection, { owner, id }: Ref): boolean =>
  takes.some(({ value, during }: Take) => [value, during].some((one) => one?.owner === owner && one.id === id));

/** What its records take would stay taken. */
export const refusedRemovalOfTaking = ({ name }: Collection) =>
  refusal(
    `${name}: takes`,
    `${name} cannot be removed, because its records take something. No migration can give that back yet.`,
    "Take this change back.",
  );
