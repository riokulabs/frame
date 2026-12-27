// Every record that fits, one after another: `for await (const invoice of data.invoice.each({ ... }))` (RFC 27).
import type { FindOptions } from "../data-access.ts";
import type { InCode } from "../include.ts";
import type { FoundRecord, Page, Question } from "./question.ts";

/** What `each` decides by itself. */
const ownNames = ["limit", "after", "offset", "count"] as const;
/** The most that one question can give. */
const mostAtOnce = 200;

export type EachQuestion = Omit<Question, "from" | "include" | (typeof ownNames)[number]> & {
  readonly include?: InCode;
};
export type Each = (question: EachQuestion, options?: FindOptions) => AsyncIterable<FoundRecord>;
type Find = (
  question: Omit<Question, "from" | "include"> & { readonly include?: InCode },
  options?: FindOptions,
) => Promise<Page>;

/** With the records that its relations bring along, a page can be too large for one answer. Then a smaller one may fit. */
const isTooLarge = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "data.query_too_large";

/**
 * Each page is a question of its own to `find`, so it has the same rights, the same time and the same connection as one
 * that code asks. Whoever leaves the loop early asks nothing more.
 */
export const eachOf =
  (find: Find): Each =>
  (question, options) => {
    // A copy of anything else would be an empty question, which finds everything.
    if (typeof question !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(question ?? []))) {
      throw new TypeError("Expected: an object with what to find. An empty one gives every record.");
    }
    const wrong = ownNames.find((name) => Object.hasOwn(question, name));
    if (wrong !== undefined) {
      throw new TypeError(`${wrong}: leave it out. "each" gives every record that fits. For one page there is "find".`);
    }
    return { [Symbol.asyncIterator]: () => recordsOf((page) => find({ ...question, ...page }, options)) };
  };

async function* recordsOf(pageAt: (page: { readonly limit: number; readonly after?: string }) => Promise<Page>) {
  let limit = mostAtOnce;
  let after: string | undefined;
  while (true) {
    try {
      const page = await pageAt({ limit, ...(after !== undefined && { after }) });
      yield* page.records;
      after = page.next;
      if (after === undefined) {
        return;
      }
    } catch (error) {
      if (limit === 1 || !isTooLarge(error)) {
        throw error;
      }
      limit = Math.ceil(limit / 4);
    }
  }
}
