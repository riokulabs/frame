export interface Result {
  /** Each one names the place and how to fix it. None means that the check passed. */
  problems: string[];
  /** What was looked at. */
  note: string;
}
