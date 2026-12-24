// What differed once is made again before it counts (RFC 33 rule 31).
import { isDeepStrictEqual } from "node:util";

export const timesAgain = 2;

/** The same thing on both sides, in one run. `undefined`: it did not come so far. */
export interface Both {
  readonly one: unknown;
  readonly other: unknown;
}

/** Whether each side gave the same in every run, so that the difference is one of the sides and not of chance. */
export const isSteady = ([first, ...more]: readonly [Both, ...Both[]]): boolean =>
  more.every(({ one, other }) => isDeepStrictEqual(one, first.one) && isDeepStrictEqual(other, first.other));
