// Conditions about a ticket, and records with some of its fields.

import type { CheckedCondition, Item, Loaded, Operator, Param, Part, Plain, Way } from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";

export const app = (id: string) => ({ owner: "app", id });
export const team = app("fld_team");
export const priority = app("fld_priority");
export const title = app("fld_title");
export const blue = "0197f0c2-0000-7000-8000-00000000000b";
export const red = "0197f0c2-0000-7000-8000-00000000000c";

type Value = Item | readonly Item[] | Param;
export const is = (field: Part, form: Form, op: Operator, value?: Value): CheckedCondition => ({
  ...{ field, op, form },
  ...(value === undefined ? {} : { value }),
});

const nameOf = (field: Part) =>
  "system" in field ? field.system : "currencyOf" in field ? `the currency of ${field.currencyOf.id}` : field.id;

/** Every record counts. */
export const all = (): Plain => ({ and: [] });

type Has = Loaded["has"];
const notLoaded: Has = () => {
  throw new RangeError("not here");
};

/** By the ID of the field or the name of a system field. Any other field was not loaded. */
export const recordWith = (values: Readonly<Record<string, Item | null>>, has: Has = notLoaded): Loaded => ({
  has,
  value: (field) => values[nameOf(field)] as Item | null,
});

/**
 * The same numbers for the same seed, so that a failure can be repeated (mulberry32). With a simpler generator, whose low
 * bits soon repeat, some conditions never came up.
 */
export function randomFrom(seed: number): Random {
  let state = seed;
  return (items) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[((mixed ^ (mixed >>> 14)) >>> 0) % items.length] as (typeof items)[number];
  };
}
export type Random = <T>(items: readonly T[]) => T;

export const customers = app("col_customer");
export const tasks = app("col_task");
export const toCustomer: Way = { to: app("fld_customer") };
export const fromTasks: Way = { from: { collection: tasks, field: app("fld_ticket") } };
