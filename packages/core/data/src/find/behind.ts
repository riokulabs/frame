// Which records come after a mark (RFC 27 rules 17, 18 and 21).
import type { Forms, Json } from "@unpublished/contracts";

/** One value that the order goes by. */
export interface Step {
  /** With the name of its table in front. */
  readonly column: string;
  readonly form: keyof Forms;
  readonly mayBeEmpty: boolean;
  readonly descending: boolean;
  /** The statement says that empty values are the lowest. Without it, the server's own order of an index counts. */
  readonly saysEmpty: boolean;
  /** The saved values in their order, if they do not go by themselves. */
  readonly ranks?: readonly string[];
}
/** For a statement. An empty list of `or` fits nothing. */
export type Condition =
  | { readonly and: readonly Condition[] }
  | { readonly or: readonly Condition[] }
  | { readonly column: string; readonly isEmpty: boolean }
  | { readonly column: string; readonly op: "in" | "not in"; readonly values: readonly string[] }
  | {
      readonly column: string;
      readonly op: "=" | "<" | "<=" | ">" | ">=";
      readonly form: keyof Forms;
      readonly value: Json;
    };

/**
 * `values` are those of the last record, one for each step. The first comparison lets both servers begin at the right
 * place of an index, which an `or` alone does not.
 */
export function behind([step, ...steps]: readonly Step[], [value = null, ...values]: readonly Json[]): Condition {
  if (step === undefined) {
    return { or: [] };
  }
  const { from, later, same } = placesOf(step, value);
  if (steps.length === 0) {
    return { or: later };
  }
  const inner: Condition = { or: [...later, { and: [same, behind(steps, values)] }] };
  return from === undefined ? inner : { and: [from, inner] };
}

interface Places {
  /** At this value or after it. Absent if it would help no index. */
  readonly from?: Condition;
  /** Each is after it. */
  readonly later: readonly Condition[];
  readonly same: Condition;
}

function placesOf(step: Step, value: Json): Places {
  const { column, form, descending, mayBeEmpty, ranks } = step;
  const empty: Condition = { column, isEmpty: true };
  // The lowest of all, so going down it comes last.
  const emptyLater = descending && mayBeEmpty ? [empty] : [];
  if (value === null) {
    return { later: descending ? [] : [{ column, isEmpty: false }], same: empty };
  }
  if (ranks !== undefined) {
    return rankedIn(step, ranks, String(value), emptyLater);
  }
  const compared = (op: "=" | "<" | "<=" | ">" | ">="): Condition => ({ column, op, form, value });
  const from = compared(descending ? "<=" : ">=");
  return {
    from: emptyLater.length === 0 ? from : { or: [from, ...emptyLater] },
    later: [compared(descending ? "<" : ">"), ...emptyLater],
    same: compared("="),
  };
}

/** By the place in the schema. All that the model does not have share the last one. */
function rankedIn(step: Step, ranks: readonly string[], value: string, emptyLater: readonly Condition[]): Places {
  const { column, descending } = step;
  const place = ranks.indexOf(value);
  const isKnown = place >= 0;
  const before = isKnown ? ranks.slice(0, place) : ranks;
  const upTo = ranks.slice(0, place + 1);
  const above: Condition[] = isKnown ? [{ column, op: "not in", values: upTo }] : [];
  return {
    later: descending ? [{ column, op: "in", values: before }, ...emptyLater] : above,
    same: isKnown ? { column, op: "in", values: [value] } : { column, op: "not in", values: ranks },
  };
}
