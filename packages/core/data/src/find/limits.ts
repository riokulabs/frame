// How much a question may ask for (RFC 27 rules 6, 7, 9, 10, 40 and 44).
import type { CheckedCondition } from "@unpublished/conditions";
import type { ConditionFault } from "@unpublished/schema";
import type { ReadQuestion } from "./read-question.ts";

export const most = { limit: 200, records: 10_000, sort: 3, levels: 3 };
export const usualLimit = 25;

export const tooLarge = (field: string, what: string, limit: { readonly most: number; readonly found: number }) =>
  ({ field, message: `Expected: at most ${limit.most}${what}.`, limit }) satisfies ConditionFault;

/** A fault if the answer could have too many records, with all that comes along. */
export function tooManyRecords(question: ReadQuestion): ConditionFault[] {
  const found = recordsIn(question);
  const what = " records in the answer, with all that come along";
  return found > most.records ? [tooLarge("include", what, { most: most.records, found })] : [];
}

function recordsIn({ limit, include }: Pick<ReadQuestion, "limit" | "include">): number {
  const each = include.map(({ isSingle, question }) => recordsIn(isSingle ? { ...question, limit: 1 } : question));
  // One above the highest is refused by itself.
  return Math.min(limit, most.limit) * each.reduce((sum, records) => sum + records, 1);
}

/** Its own size only. How large the rules are is not for whoever asks (RFC 22 rule 39). */
export function tooLargeWith(condition: CheckedCondition = { and: [] }): string {
  const sizes = sizesIn(condition);
  const values = sizes.reduce((sum, size) => sum + size, 0);
  return `This question has ${sizes.length} comparisons and ${values} values in lists. Together with the access rules, that is too large.`;
}

/** For each comparison, how many values its list has. */
function sizesIn(condition: CheckedCondition): number[] {
  if ("form" in condition) {
    return ["value" in condition && Array.isArray(condition.value) ? condition.value.length : 0];
  }
  const { relation: _relation, collection: _collection, ...parts } = { relation: 0, collection: 0, ...condition };
  return Object.values(parts).flat().flatMap(sizesIn);
}
