// Every record that fits, one after another: `for await (const invoice of data.invoice.each({ ... }))` (RFC 27).
import type { FindOptions } from "../data-access.ts";
import type { InCode } from "../include.ts";
import type { FoundRecord, Page, Question } from "./question.ts";

/** What `each` decides by itself. */
const ownNames = ["limit", "after", "offset", "count"] as const;
/** The most that one question can give. */
const mostAtOnce = 200;
/**
 * On a question of `each`: a page with fewer records than its limit is good too, if 200 are too many for one answer with all that
 * they bring along. `data` tries that itself. Around it, an action would count each try that was too large as an error of its code.
 * Its value is an object of this loop alone, so that `data` knows which page nobody needs any more.
 */
export const takesFewer: unique symbol = Symbol.for("data.takesFewer");

export type EachQuestion = Omit<Question, "from" | "include" | (typeof ownNames)[number]> & {
  readonly include?: InCode;
};
export type Each = (question: EachQuestion, options?: FindOptions) => AsyncIterable<FoundRecord>;
type Find = (
  question: Omit<Question, "from" | "include"> & { readonly include?: InCode },
  options?: FindOptions,
) => Promise<Page>;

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
    return {
      async *[Symbol.asyncIterator]() {
        let [limit, after] = [mostAtOnce, undefined as string | undefined];
        const loop = {};
        do {
          const asked = { ...question, limit, ...(after !== undefined && { after }), [takesFewer]: loop };
          const page = await find(asked, options);
          yield* page.records;
          after = page.next;
          limit = page.records.length;
        } while (after !== undefined);
      },
    };
  };
