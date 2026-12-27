// How much a question may ask for (RFC 27 rules 6, 7, 9, 10, 40 to 42 and 44).
import { askedOfRelated, type CheckedCondition, type Part } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { type AnyCollection, type ConditionFault, coreMember } from "@unpublished/schema";
import type { ReadQuestion } from "./read-question.ts";

export const most = { limit: 200, records: 10_000, textBytes: 16_000_000, sort: 3, levels: 3 };
/** All texts that one statement gives before it is known whether the long ones fit, in bytes. */
export const mostAtFirst = 1_000_000;
/** From outside, for a list without a limit. In code, such a list is complete. */
export const usualLimit = 25;
/** How long the server may work on all statements of one question, in milliseconds. */
export const mostMs = { usual: 5000, job: 60_000 };

export const tooLarge = (field: string, what: string, limit: { readonly most: number; readonly found: number }) =>
  ({ field, message: `Expected: at most ${limit.most}${what}.`, limit }) satisfies ConditionFault;

/** What is too large about the question as a whole, once each part of it was read. */
export const tooMuch = (collection: AnyCollection, question: ReadQuestion): ConditionFault[] => [
  ...tooManyRecords(question),
  ...searchesAll(collection, question),
];

/**
 * A fault if the answer could have too many records, with all that comes along. How many a complete list has is only known when
 * it is read. Then `AnswerSize` counts what is found, also in the lists that have a limit.
 */
function tooManyRecords(question: ReadQuestion): ConditionFault[] {
  if (isOpen(question)) {
    return [];
  }
  const found = recordsIn(question);
  const what = " records in the answer, with all that come along";
  return found > most.records ? [tooLarge("include", what, { most: most.records, found })] : [];
}

function recordsIn({ limit = 0, include }: Pick<ReadQuestion, "limit" | "include">): number {
  const each = include.map(({ isSingle, question }) => recordsIn(isSingle ? { ...question, limit: 1 } : question));
  // One above the highest is refused by itself.
  return Math.min(limit, most.limit) * each.reduce((sum, records) => sum + records, 1);
}

/** Whether a list in it is complete, so that nobody knows before how many records it has. */
const isOpen = ({ limit, include }: Pick<ReadQuestion, "limit" | "include">): boolean =>
  limit === undefined ||
  include.some(({ isSingle, question }) => isOpen(isSingle ? { ...question, limit: 1 } : question));

type Compared = Extract<CheckedCondition, { form: unknown }>;
const exact = ["eq", "in"];
const byOrder = [...exact, "startsWith", "lt", "lte", "gt", "gte"];
const folded = ["ieq", "istartsWith"];
const anywhere = ["contains", "icontains"];

/**
 * A fault if the server would have to look into every record for a part of a text. What comes along is narrowed by its
 * relation, and a workspace has few members. The access rules are not in the question yet, so everybody hears the same.
 */
function searchesAll(collection: AnyCollection, { where }: Pick<ReadQuestion, "where">): ConditionFault[] {
  const found = searchesIn(where?.condition, isSame(collection, coreMember));
  if (found === 0 || holdingIn(where?.condition).some((one) => isNarrow(collection, one))) {
    return [];
  }
  const message =
    'Expected: beside "contains" or "icontains", and not inside "or" or "not", a comparison that narrows the list: ' +
    '"eq" or "in" with an ID or a relation, or one such as "eq", "startsWith" or "gte" with a field that comes first in an index.';
  return [{ field: "where", message, limit: { most: 0, found } }];
}

/** How many look anywhere in a text. Those of the members are free, but not what a relation of theirs leads to. */
function searchesIn(condition: CheckedCondition = { and: [] }, areMembers = false): number {
  if ("form" in condition) {
    return anywhere.includes(condition.op) && !areMembers ? 1 : 0;
  }
  const areStill = areMembers && !("relation" in condition && !isSame(condition.collection, coreMember));
  return partsOf(condition).reduce((sum, part) => sum + searchesIn(part, areStill), 0);
}

/** Those that every record of the list has to fit. */
function holdingIn(condition: CheckedCondition = { and: [] }): Compared[] {
  return "and" in condition ? condition.and.flatMap(holdingIn) : "form" in condition ? [condition] : [];
}

function isNarrow({ fields, indexes, title }: AnyCollection, { field: part, op, collection }: Compared): boolean {
  if ("currencyOf" in part) {
    return false;
  }
  const isId = "system" in part && part.system === "id";
  if (exact.includes(op) && (isId || collection !== undefined)) {
    return true;
  }
  const isFirst = indexes.some(
    ([first]) => first !== undefined && isSame("field" in first ? first.field : first, part),
  );
  if (folded.includes(op)) {
    return isFirst || (title !== undefined && isSame(title, part));
  }
  const isUnique = fields.some((field) => isSame(field, part) && (field.type === "number" || isUniqueBy(field)));
  return byOrder.includes(op) && (isFirst || isUnique);
}

const isUniqueBy = (field: object) => "unique" in field && field.unique === true;
const isSame = (one: Ref | Part, other: Ref | Part) =>
  "system" in one || "system" in other
    ? "system" in one && "system" in other && one.system === other.system
    : "id" in one && "id" in other && one.owner === other.owner && one.id === other.id;

/** Its own size only. How large the rules are is not for whoever asks (RFC 22 rule 39). */
export function tooLargeWith(condition: CheckedCondition = { and: [] }): string {
  const sizes = comparisonsIn(condition).map(({ value }) => (Array.isArray(value) ? value.length : 0));
  const values = sizes.reduce((sum, size) => sum + size, 0);
  return `This question has ${sizes.length} comparisons and ${values} values in lists. Together with the access rules, that is too large.`;
}

function comparisonsIn(condition: CheckedCondition = { and: [] }): Compared[] {
  return "form" in condition ? [condition] : partsOf(condition).flatMap((part) => comparisonsIn(part));
}

function partsOf(condition: Exclude<CheckedCondition, Compared>): CheckedCondition[] {
  if ("relation" in condition) {
    const [, asked] = askedOfRelated(condition);
    return [asked];
  }
  return Object.values(condition).flat();
}
