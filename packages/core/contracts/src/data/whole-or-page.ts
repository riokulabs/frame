// The two ways to ask for records in code: all that fit, or one page of them.
import type { InCode } from "../include.ts";
import type { Question } from "./question.ts";

/** What only a question for a page has. */
const pageKeys = ["limit", "after", "offset", "count"] as const;

/** Asks for every record that fits. */
export type ListQuestion = Omit<Question, "from" | "include" | (typeof pageKeys)[number]> & {
  readonly include?: InCode;
};
/** Asks for `limit` records, and says whether there are more. */
export type PageQuestion = Omit<Question, "from" | "include" | "limit"> & {
  readonly include?: InCode;
  readonly limit: number;
};

/** Throws a `TypeError` for a key of a page, also for one that is `undefined`: whoever wrote it meant a limit. */
export function checkList(question: object, method: "each" | "find"): void {
  const wrong = pageKeys.find((name) => Object.hasOwn(question, name));
  if (wrong !== undefined) {
    throw new TypeError(
      `${wrong}: leave it out. "${method}" gives every record that fits. For one page there is "page".`,
    );
  }
}

export function checkPage(question: object): void {
  if ((question as { readonly limit?: unknown }).limit === undefined) {
    throw new TypeError('limit: "page" needs one, such as 25. For every record that fits there is "find".');
  }
}
