// How long the history of a record is shown. The database can have it for longer: a whole month goes at once.

/** In milliseconds, by the settings of the app. */
export interface KeptFor {
  /** Who changed which field, and when. */
  readonly entriesMs: number;
  /** What stood there before and after. Never longer than the entries. */
  readonly valuesMs: number;
}

const day = 24 * 60 * 60 * 1000;
/** For whoever has no settings, such as a test of this package. */
export const usuallyKept: KeptFor = { entriesMs: 400 * day, valuesMs: 90 * day };

/** The oldest moment that still counts, `ms` before `now`. */
export const agoFrom = (now: string, ms: number): string => new Date(Date.parse(now) - ms).toISOString();
