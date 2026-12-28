// A list, taken apart: what decides the text of its statement, and the values that it is about (RFC 82 rules 2, 3 and 5).
import type { Rule } from "@unpublished/access";
import { type Checked, checkedParams, type Item, type Plain, plainOf } from "@unpublished/conditions";
import type { Json, Ref } from "@unpublished/contracts";
import type { ParamSlots, Slot, SlotOf } from "@unpublished/database";
import type { AskerSlots } from "../who/who.ts";
import { keyOf } from "./names.ts";
import type { Listed } from "./statement.ts";

type Params = Readonly<Record<string, Item | readonly Item[] | undefined>>;
/** Everything that another request can have in its place. */
export interface ValuesOfList {
  /** Those of the rule, such as the member, and those of the filter. */
  readonly params: Params;
  readonly ids?: readonly string[];
  /** The last record of the page before: its values, and then its ID. */
  readonly mark?: readonly Json[];
  /** Whoever asks, if the answer says who it is. */
  readonly asker?: { readonly token: string; readonly member: string };
  /** One more than the page has, which says whether more follow. */
  readonly limit: number;
  readonly offset: number;
  /** The longest text that comes, or the longest that does not. */
  readonly bytes?: number;
}

/** What is the same for everybody with this form. There is no value in it. */
export type TextOfList = Pick<
  Listed,
  "model" | "collection" | "tables" | "table" | "readable" | "select" | "links" | "sort"
> & {
  readonly rule: Omit<Rule, "params">;
  /** What the question asks for, with a param for each value. */
  readonly where: Plain;
  readonly texts?: Pick<NonNullable<Listed["texts"]>, "only">;
  readonly has: { readonly ids: boolean; readonly mark: boolean; readonly asker: boolean };
};

export interface SlotsOfList {
  readonly params: ParamSlots;
  readonly where: Plain;
  readonly ids?: Slot<readonly string[]>;
  readonly mark?: readonly Slot<Json>[];
  readonly asker?: AskerSlots;
  readonly limit: Slot<number>;
  readonly offset: Slot<number>;
  readonly bytes?: Slot<number>;
}

export function splitOf(listed: Listed): {
  readonly form: string;
  readonly given: ValuesOfList;
  /** Only for a form that nobody has asked for yet. */
  readonly textOf: () => TextOfList;
} {
  const { model, collection, tables, table, readable, select, links, sort } = listed;
  const { rule, where, ids, after, guess, limit, offset, texts } = listed;
  const { params, ...ofRoles } = rule;
  const filter = where && filterOf(where);
  const has = { ids: ids !== undefined, mark: after !== undefined, asker: guess !== undefined };
  // A rule is worked out once for each set of roles, and never changes. So the same `where` means the same roles and the same right.
  const form = JSON.stringify([
    ...[numberOf(rule.where), numberOf(table), has, texts?.only ?? null],
    ...[select?.map((part) => JSON.stringify(part)).sort() ?? null, links?.map(keyOf).sort() ?? null],
    ...[sort.map(({ name, descending }) => [name, descending]), filter?.plain ?? null],
  ]);
  return {
    form,
    given: {
      ...{ params: { ...params[checkedParams], ...filter?.values }, limit: limit + 1, offset },
      ...(ids && { ids }),
      ...(after && { mark: [...after.values, after.id] }),
      ...(guess && { asker: guess.asker }),
      ...(texts && { bytes: texts.bytes }),
    },
    textOf: () => ({
      ...{ model, collection, tables, table, readable, sort, rule: ofRoles, has },
      ...{ where: filter === undefined ? { and: [] } : withRights(filter.plain, readable) },
      ...(select && { select }),
      ...(links && { links }),
      ...(texts && { texts: { only: texts.only } }),
    }),
  };
}

/** Each of these functions is kept with the text. So they stand alone, where no value and no session is in their reach. */
export function slotsIn({ has, sort, texts, where }: TextOfList, slotOf: SlotOf<ValuesOfList>): SlotsOfList {
  return {
    ...{ where, limit: slotOf(({ limit }) => limit), offset: slotOf(({ offset }) => offset) },
    params: (name) => slotOf(({ params }) => (Object.hasOwn(params, name) ? params[name] : undefined)),
    ...(has.ids && { ids: slotOf(({ ids = [] }) => ids) }),
    ...(has.mark && { mark: [...sort, "id"].map((_, index) => slotOf(({ mark }) => mark?.[index] ?? null)) }),
    ...(has.asker && {
      asker: { token: slotOf(({ asker }) => asker?.token ?? ""), member: slotOf(({ asker }) => asker?.member ?? "") },
    }),
    ...(texts && { bytes: slotOf(({ bytes = 0 }) => bytes) }),
  };
}

export const isZero = (value: number): boolean => value === 0;

/** Stands where the records of a collection are held to the rights of whoever asks. The form already says which these are. */
type Rights = { readonly and: readonly []; readonly rightsOf: Ref };

/** The params of a rule have names without a space. */
const paramFor = (index: number) => `value ${index}`;

/** The filter with a param for each value. A text that is looked for without its capital letters is folded by now. */
function filterOf(where: Checked): { readonly plain: Plain; readonly values: Params } {
  const values: Record<string, Item | readonly Item[]> = {};
  const plain = plainOf(where, ({ owner, id }): Rights => ({ and: [], rightsOf: { owner, id } }));
  const named = eachIn(plain, (one) => {
    if (!("field" in one) || one.value === undefined) {
      return one;
    }
    const { value } = one;
    if (typeof value === "object" && "param" in value) {
      throw new TypeError("A filter has values, and no params.");
    }
    const param = paramFor(Object.keys(values).length);
    values[param] = value;
    return { ...one, value: { param } };
  });
  return { plain: named, values };
}

const withRights = (plain: Plain, readable: Listed["readable"]): Plain =>
  eachIn(plain, (one) => ("rightsOf" in one ? readable((one as Rights).rightsOf) : one));

/** The same condition, in which `change` was asked about each part that has no others in it. */
function eachIn(plain: Plain, change: (one: Plain) => Plain): Plain {
  if ("and" in plain && !("rightsOf" in plain)) {
    return { and: plain.and.map((one) => eachIn(one, change)) };
  }
  if ("or" in plain) {
    return { or: plain.or.map((one) => eachIn(one, change)) };
  }
  if ("some" in plain) {
    return { ...plain, some: eachIn(plain.some, change) };
  }
  return "none" in plain ? { ...plain, none: eachIn(plain.none, change) } : change(plain);
}

const numbers = new WeakMap<object, number>();
let last = 0;
/** Each object has its own, as long as it is there. */
function numberOf(one: object): number {
  const known = numbers.get(one);
  if (known !== undefined) {
    return known;
  }
  last += 1;
  numbers.set(one, last);
  return last;
}
