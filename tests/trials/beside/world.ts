// What stands in the database of each of the three apps before a round.

/** Companies with so many tents. The last one has fewer than a list shows. */
export const tentsOf = { acme: 10_000, other: 10_000, few: 5 } as const;

/** One for each person. `visitor` has no right to anything. */
export interface Tokens {
  readonly clerk: string;
  readonly visitor: string;
  readonly other: string;
  readonly few: string;
  readonly ended: string;
  readonly leaves: string;
  /** For our app: what its owner names to end the one, and to take the role of the other. */
  readonly endedId?: string;
  readonly leavesId?: string;
}
/** What only an owner or the database can do, in the middle of the questions. */
export type Order = "end token" | "take role";
export const names = {
  address: "TRIAL_ADDRESS",
  host: "TRIAL_HOST",
  tokens: "TRIAL_TOKENS",
  password: "TRIAL_PASSWORD",
};
