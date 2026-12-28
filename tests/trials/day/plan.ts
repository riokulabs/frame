// What is broken in a trial of the connections and the database, in which order, and when.
import type { CutOrder } from "../support/line.ts";

export type Step =
  | { readonly what: "cut"; readonly order: CutOrder }
  | { readonly what: "database killed"; readonly forMs: number }
  | { readonly what: "database away"; readonly forMs: number };
export interface PlannedStep {
  readonly step: Step;
  /** So long nothing is broken after it, so that the count can tell one fault from the next. */
  readonly restMs: number;
}

const minute = 60_000;
const times = (count: number, step: Step): readonly Step[] => Array.from({ length: count }, () => step);

/** For an hour, with more than twice as many cuts while saving as are needed: only there can something be done twice. */
const ofHour: readonly Step[] = [
  ...times(24, { what: "cut", order: "saving" }),
  // Whoever made a new record and heard no answer makes it once more. An hour has to show that at least 5 times, on each database.
  ...times(20, { what: "cut", order: "creating" }),
  ...times(8, { what: "cut", order: "writing" }),
  ...times(4, { what: "cut", order: "asking" }),
  ...times(8, { what: "cut", order: "idle" }),
  ...times(9, { what: "database killed", forMs: 2000 }),
  ...times(4, { what: "database away", forMs: 5000 }),
  ...times(3, { what: "database away", forMs: minute }),
];
/** Only in an hour. It is always the last one: whatever comes after it is a day of its own. */
const longest: Step = { what: "database away", forMs: 10 * minute };
/** To find a planted fault in a few minutes. */
const ofProof: readonly Step[] = [
  ...times(8, { what: "cut", order: "saving" }),
  ...times(5, { what: "cut", order: "writing" }),
  ...times(2, { what: "database killed", forMs: 2000 }),
];

/** The servers have a tail of 5 seconds after a cut, and of 30 after the database is back, with some seconds until that is so. */
const restOf = ({ what }: Step): number => (what === "cut" ? 8000 : 45_000);
const beginMs = 30_000;
/** Jobs and letters that the last fault has hit need this long. */
const endMs = minute;

/** The steps in an order that the seed decides, with the time that is left between them. */
export function planOf(minutes: number, random: () => number, isProof = false): readonly PlannedStep[] {
  const mixed = (isProof ? ofProof : ofHour)
    .map((step) => ({ step, place: random() }))
    .toSorted((a, b) => a.place - b.place)
    .map(({ step }) => step);
  let left = minutes * minute - beginMs - endMs;
  const all: Step[] = [];
  // In less than an hour, as many of them as there is time for.
  for (const step of minutes >= 60 ? [longest, ...mixed] : mixed) {
    const needed = restOf(step) + ("forMs" in step ? step.forMs : 0);
    if (needed <= left) {
      all.push(step);
      left -= needed;
    }
  }
  const more = left / all.length;
  const inOrder = all[0] === longest ? [...all.slice(1), longest] : all;
  // Never more than what is left, or the people would have gone home before the last step.
  return inOrder.map((step) => ({ step, restMs: restOf(step) + Math.round(more * random()) }));
}

export const beforePlan = beginMs;
