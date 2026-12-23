// Whether a right holds for one record in memory (RFC 22 rules 30 and 36).
import { holds, type Loaded } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Part, Rule } from "./rule-of.ts";

export type Decision =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "data.not_found" | "access.denied" | "access.restricted" | "access.field_denied";
      readonly message?: string;
      readonly fields?: readonly Ref[];
    };

export interface Question {
  readonly rule: Rule;
  /** The rule for reading the record. Only a new one needs none. */
  readonly reading: Rule | "new record";
  /** Before a change, or the new one. */
  readonly record: Loaded;
  /** With "not known yet", a yes is not the final one. */
  readonly after: Loaded | "not known yet" | "no change";
  /** Those that are given or changed. */
  readonly fields: readonly Ref[];
  /** The right to the action takes the place of the grant for this record: only reading and restrictions are asked. */
  readonly declared?: boolean;
}

/** Gives the first answer that applies, so that nobody learns of a record that they may not see. */
export function decide(question: Question): Decision {
  const { rule, reading, record, after, fields, declared = false } = checked(question);
  if (reading !== "new record" && !fitsBefore(reading, record)) {
    return { ok: false, code: "data.not_found" };
  }
  const next = typeof after === "string" ? undefined : after;
  /** By side, the parts that fit. For a change it is the same part before and after (rule 30). */
  const fitting = rule.sides.map(({ parts }) => parts.filter((part) => fitsBoth(part, rule, record, next)));
  // With nobody in the list no restriction is asked either, so a declared right does not help.
  if (rule.sides.length === 0 || (!declared && (rule.never || fitting.some((parts) => parts.length === 0)))) {
    return { ok: false, code: "access.denied" };
  }
  const refusing = rule.must.find(
    ({ must }) => ![record, ...(next === undefined ? [] : [next])].every((one) => holds(must, one, rule.params)),
  );
  if (refusing !== undefined) {
    return { ok: false, code: "access.restricted", message: refusing.message };
  }
  const uncovered = fields.filter(
    ({ owner, id }) => !fitting.every((parts) => parts.some((part) => part.fields.has(`${owner}.${id}`))),
  );
  return declared || uncovered.length === 0
    ? { ok: true }
    : { ok: false, code: "access.field_denied", fields: uncovered };
}

function fitsBefore({ never, sides, must, params }: Rule, record: Loaded): boolean {
  const fits = (plain: Part["before"]) => holds(plain, record, params);
  return (
    !never &&
    sides.length > 0 &&
    sides.every(({ parts }) => parts.some(({ before }) => fits(before))) &&
    must.every((one) => fits(one.must))
  );
}

const fitsBoth = (
  { before, after = before }: Part,
  { params }: Rule,
  record: Loaded,
  next: Loaded | undefined,
): boolean => holds(before, record, params) && (next === undefined || holds(after, next, params));

/** Whoever leaves something out in JavaScript gets an error, and never a yes. */
function checked(question: Question): Question {
  const { rule, reading, record, after, fields, declared } = question;
  const wrong = [
    isRule(rule) ? [] : "rule",
    reading === "new record" || isRule(reading) ? [] : "reading",
    isLoaded(record) ? [] : "record",
    after === "not known yet" || after === "no change" || isLoaded(after) ? [] : "after",
    Array.isArray(fields) ? [] : "fields",
    declared === undefined || typeof declared === "boolean" ? [] : "declared",
  ].flat();
  if (wrong.length > 0) {
    throw new TypeError(`decide has to know: ${wrong.join(", ")}.`);
  }
  return question;
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
const isRule = (value: unknown): value is Rule =>
  isObject(value) && "never" in value && "sides" in value && Array.isArray(value.sides) && "must" in value;
const isLoaded = (value: unknown): value is Loaded =>
  isObject(value) && "value" in value && typeof value.value === "function";
