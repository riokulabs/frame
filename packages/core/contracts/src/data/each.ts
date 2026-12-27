// Every record that fits, one after another: `for await (const invoice of data.invoice.each({ ... }))` (RFC 27).
import type { FindOptions } from "../data-access.ts";
import type { FoundRecord, Page } from "./question.ts";
import { checkList, type ListQuestion, type PageQuestion } from "./whole-or-page.ts";

/** The most that one question can give. */
const mostAtOnce = 200;
/**
 * On a question of `each`: a page with fewer records than its limit is good too, if 200 are too many for one answer with all that
 * they bring along. `data` tries that itself. Around it, an action would count each try that was too large as an error of its code.
 * Its value is an object of this loop alone, so that `data` knows which page nobody needs any more.
 */
export const takesFewer: unique symbol = Symbol.for("data.takesFewer");

export type Each = (question: ListQuestion, options?: FindOptions) => AsyncIterable<FoundRecord>;
type AskPage = (question: PageQuestion, options?: FindOptions) => Promise<Page>;

/**
 * Each page is a question of its own to `page`, so it has the same rights, the same time and the same connection as one
 * that code asks. Whoever leaves the loop early asks nothing more.
 */
export const eachOf =
  (ask: AskPage): Each =>
  (question, options) => {
    // A copy of anything else would be an empty question, which finds everything.
    if (typeof question !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(question ?? []))) {
      throw new TypeError("Expected: an object with what to find. An empty one gives every record.");
    }
    checkList(question, "each");
    return {
      async *[Symbol.asyncIterator]() {
        let [limit, after] = [mostAtOnce, undefined as string | undefined];
        const loop = {};
        do {
          const asked = { ...question, limit, ...(after !== undefined && { after }), [takesFewer]: loop };
          const page = await ask(asked, options);
          yield* page.records;
          after = page.next;
          limit = page.records.length;
        } while (after !== undefined);
      },
    };
  };
